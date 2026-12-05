//! KALLED: crypto price calls with skin in the game.
//!
//! A caller locks a SOL bond behind a price call. Anyone bets WITH or AGAINST.
//! After the deadline anyone settles with a Pyth price update. All maths is
//! exact integer maths (u128 intermediates, floor division). Dust from flooring
//! stays in the call account.
//!
//! Money model: every lamport of stake sits in the `Call` PDA itself. The
//! caller's bond is recorded as a WITH position owned by the caller.
//!   - Call right:  AGAINST pool (minus 2% caller fee) -> WITH stakers pro-rata,
//!                  fee -> caller.
//!   - Call wrong:  bond + WITH pool -> AGAINST stakers pro-rata.
//!   - Unchallenged (nobody staked AGAINST), right or wrong, or unsettled for 24h:
//!                  everyone is refunded; the caller's record is not touched.

use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use pyth_solana_receiver_sdk::price_update::{get_feed_id_from_hex, PriceUpdateV2, VerificationLevel};

declare_id!("GYVMpHJJUWcnRW4msZoYg5gkgUxbCRA4vo5Nsx7rcy8d");

/// Minimum caller bond: 0.1 SOL.
pub const MIN_BOND: u64 = 100_000_000;
/// Minimum single bet: 0.001 SOL (stops dust-spam positions).
pub const MIN_BET: u64 = 1_000_000;
/// A call's deadline must be at least this far in the future when created.
pub const MIN_DURATION: i64 = 60;
/// Pyth publish_time must fall in [deadline, deadline + SETTLE_WINDOW].
pub const SETTLE_WINDOW: i64 = 300;
/// If nobody settles within this long after the deadline, anyone can void
/// the call and everyone is refunded (funds can never be stuck).
pub const VOID_AFTER: i64 = 24 * 60 * 60;
/// Caller fee on the losing pool when the call is right: 2% = 200 bps.
pub const FEE_BPS: u64 = 200;
/// Target prices are USD with 8 decimals (1e8 = $1.00).
pub const PRICE_DECIMALS: i32 = 8;
/// Reject Pyth prices whose confidence interval is wider than 1% of price.
pub const MAX_CONF_BPS: u128 = 100;

#[program]
pub mod kalled {
    use super::*;

    pub fn create_call(
        ctx: Context<CreateCall>,
        call_id: u64,
        asset: Asset,
        above: bool,
        target_price: u64,
        deadline: i64,
        bond: u64,
    ) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        require!(bond >= MIN_BOND, KalledError::BondTooSmall);
        require!(target_price > 0, KalledError::BadTarget);
        require!(
            deadline >= now.checked_add(MIN_DURATION).ok_or(KalledError::MathOverflow)?,
            KalledError::DeadlineTooSoon
        );

        let rec = &mut ctx.accounts.caller_record;
        if rec.caller == Pubkey::default() {
            rec.caller = ctx.accounts.caller.key();
            rec.bump = ctx.bumps.caller_record;
        }
        require!(call_id == rec.calls, KalledError::WrongCallId);
        rec.calls = rec.calls.checked_add(1).ok_or(KalledError::MathOverflow)?;

        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.caller.to_account_info(),
                    to: ctx.accounts.call.to_account_info(),
                },
            ),
            bond,
        )?;

        let call = &mut ctx.accounts.call;
        call.caller = ctx.accounts.caller.key();
        call.id = call_id;
        call.asset = asset;
        call.above = above;
        call.target_price = target_price;
        call.deadline = deadline;
        call.bond = bond;
        call.with_total = bond; // bond counts as a WITH stake
        call.against_total = 0;
        call.status = Status::Open;
        call.fee = 0;
        call.settle_price = 0;
        call.settle_time = 0;
        call.bump = ctx.bumps.call;

        let pos = &mut ctx.accounts.caller_position;
        pos.call = call.key();
        pos.owner = ctx.accounts.caller.key();
        pos.side = Side::With;
        pos.amount = bond;
        pos.claimed = false;
        pos.bump = ctx.bumps.caller_position;
        Ok(())
    }

    pub fn bet(ctx: Context<Bet>, side: Side, amount: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let call = &mut ctx.accounts.call;
        require!(call.status == Status::Open, KalledError::NotOpen);
        require!(now < call.deadline, KalledError::BettingClosed);
        require!(amount >= MIN_BET, KalledError::BetTooSmall);
        if side == Side::Against {
            require!(
                ctx.accounts.bettor.key() != call.caller,
                KalledError::CallerCannotFadeOwnCall
            );
        }

        let pos = &mut ctx.accounts.position;
        if pos.amount == 0 {
            pos.call = call.key();
            pos.owner = ctx.accounts.bettor.key();
            pos.side = side;
            pos.claimed = false;
            pos.bump = ctx.bumps.position;
        } else {
            // One side per wallet per call.
            require!(pos.side == side, KalledError::SideMismatch);
        }

        transfer(
            CpiContext::new(
                ctx.accounts.system_program.key(),
                Transfer {
                    from: ctx.accounts.bettor.to_account_info(),
                    to: call.to_account_info(),
                },
            ),
            amount,
        )?;

        pos.amount = pos.amount.checked_add(amount).ok_or(KalledError::MathOverflow)?;
        match side {
            Side::With => {
                call.with_total = call.with_total.checked_add(amount).ok_or(KalledError::MathOverflow)?
            }
            Side::Against => {
                call.against_total =
                    call.against_total.checked_add(amount).ok_or(KalledError::MathOverflow)?
            }
        }
        Ok(())
    }

    /// Anyone can settle once the deadline has passed, with a Pyth price
    /// update whose publish_time is in [deadline, deadline + SETTLE_WINDOW].
    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let call = &mut ctx.accounts.call;
        require!(call.status == Status::Open, KalledError::NotOpen);
        require!(now >= call.deadline, KalledError::TooEarlyToSettle);

        let update = &ctx.accounts.price_update;
        require!(
            update.verification_level.gte(VerificationLevel::Full),
            KalledError::PriceNotFullyVerified
        );
        let feed_id = get_feed_id_from_hex(call.asset.feed_hex())
            .map_err(|_| error!(KalledError::WrongPriceFeed))?;
        let msg = &update.price_message;
        require!(msg.feed_id == feed_id, KalledError::WrongPriceFeed);
        require!(msg.publish_time >= call.deadline, KalledError::PriceBeforeDeadline);
        require!(
            msg.publish_time <= call.deadline.checked_add(SETTLE_WINDOW).ok_or(KalledError::MathOverflow)?,
            KalledError::PriceTooOld
        );
        require!(msg.price > 0, KalledError::BadPrice);

        let price = scale_price(msg.price, msg.exponent)?;
        // confidence must be within MAX_CONF_BPS of price (same exponent for both)
        require!(
            (msg.conf as u128).checked_mul(10_000).ok_or(KalledError::MathOverflow)?
                <= (msg.price as u128).checked_mul(MAX_CONF_BPS).ok_or(KalledError::MathOverflow)?,
            KalledError::PriceTooUncertain
        );

        let call_right = if call.above { price > call.target_price } else { price < call.target_price };

        let rec = &mut ctx.accounts.caller_record;
        if call.against_total == 0 {
            // Unchallenged: nobody staked AGAINST, so nothing was at risk. Right or wrong,
            // refund everyone and leave the caller's record alone (no win, no loss, no fee).
            call.status = Status::Refund;
        } else if call_right {
            call.status = Status::WithWon;
            call.fee = bps_of(call.against_total, FEE_BPS)?;
            rec.wins = rec.wins.checked_add(1).ok_or(KalledError::MathOverflow)?;
        } else {
            call.status = Status::AgainstWon;
            rec.losses = rec.losses.checked_add(1).ok_or(KalledError::MathOverflow)?;
            rec.total_bond_lost =
                rec.total_bond_lost.checked_add(call.bond).ok_or(KalledError::MathOverflow)?;
        }
        call.settle_price = price;
        call.settle_time = msg.publish_time;
        Ok(())
    }

    /// Escape hatch: if nobody settled within VOID_AFTER of the deadline,
    /// anyone can void the call and all stakes become refundable.
    pub fn void_call(ctx: Context<VoidCall>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let call = &mut ctx.accounts.call;
        require!(call.status == Status::Open, KalledError::NotOpen);
        require!(
            now >= call.deadline.checked_add(VOID_AFTER).ok_or(KalledError::MathOverflow)?,
            KalledError::TooEarlyToVoid
        );
        call.status = Status::Refund;
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        let call = &ctx.accounts.call;
        let pos = &mut ctx.accounts.position;
        require!(call.status != Status::Open, KalledError::NotSettled);
        require!(!pos.claimed, KalledError::AlreadyClaimed);

        let stake = pos.amount;
        let payout: u64 = match call.status {
            Status::WithWon => {
                if pos.side != Side::With {
                    0
                } else {
                    let distributable =
                        call.against_total.checked_sub(call.fee).ok_or(KalledError::MathOverflow)?;
                    let mut p = stake
                        .checked_add(pro_rata(distributable, stake, call.with_total)?)
                        .ok_or(KalledError::MathOverflow)?;
                    if pos.owner == call.caller {
                        p = p.checked_add(call.fee).ok_or(KalledError::MathOverflow)?;
                    }
                    p
                }
            }
            Status::AgainstWon => {
                if pos.side != Side::Against {
                    0
                } else {
                    stake
                        .checked_add(pro_rata(call.with_total, stake, call.against_total)?)
                        .ok_or(KalledError::MathOverflow)?
                }
            }
            Status::Refund => stake,
            Status::Open => unreachable!(),
        };
        require!(payout > 0, KalledError::NothingToClaim);

        // Effects before interaction.
        pos.claimed = true;

        let call_info = ctx.accounts.call.to_account_info();
        let rent_floor = Rent::get()?.minimum_balance(call_info.data_len());
        let remaining = call_info
            .lamports()
            .checked_sub(payout)
            .ok_or(KalledError::MathOverflow)?;
        require!(remaining >= rent_floor, KalledError::VaultUnderfunded);
        **call_info.try_borrow_mut_lamports()? = remaining;
        let owner_info = ctx.accounts.owner.to_account_info();
        **owner_info.try_borrow_mut_lamports()? = owner_info
            .lamports()
            .checked_add(payout)
            .ok_or(KalledError::MathOverflow)?;
        Ok(())
    }
}

// ---------- maths ----------

/// floor(pool * stake / side_total), exact via u128.
fn pro_rata(pool: u64, stake: u64, side_total: u64) -> Result<u64> {
    require!(side_total > 0, KalledError::MathOverflow);
    let v = (pool as u128)
        .checked_mul(stake as u128)
        .ok_or(KalledError::MathOverflow)?
        / (side_total as u128);
    u64::try_from(v).map_err(|_| error!(KalledError::MathOverflow))
}

fn bps_of(amount: u64, bps: u64) -> Result<u64> {
    let v = (amount as u128).checked_mul(bps as u128).ok_or(KalledError::MathOverflow)? / 10_000u128;
    u64::try_from(v).map_err(|_| error!(KalledError::MathOverflow))
}

/// Convert a Pyth (price, exponent) pair into USD with PRICE_DECIMALS decimals.
/// price * 10^exponent = USD; we want USD * 10^PRICE_DECIMALS.
fn scale_price(price: i64, exponent: i32) -> Result<u64> {
    require!(price > 0, KalledError::BadPrice);
    let shift = PRICE_DECIMALS.checked_add(exponent).ok_or(KalledError::MathOverflow)?;
    let p = price as u128;
    let v = if shift >= 0 {
        require!(shift <= 30, KalledError::BadPrice);
        p.checked_mul(10u128.pow(shift as u32)).ok_or(KalledError::MathOverflow)?
    } else {
        require!(-shift <= 30, KalledError::BadPrice);
        p / 10u128.pow((-shift) as u32)
    };
    u64::try_from(v).map_err(|_| error!(KalledError::MathOverflow))
}

// ---------- accounts ----------

#[derive(Accounts)]
#[instruction(call_id: u64)]
pub struct CreateCall<'info> {
    #[account(mut)]
    pub caller: Signer<'info>,
    #[account(
        init_if_needed,
        payer = caller,
        space = 8 + CallerRecord::INIT_SPACE,
        seeds = [b"caller", caller.key().as_ref()],
        bump
    )]
    pub caller_record: Account<'info, CallerRecord>,
    #[account(
        init,
        payer = caller,
        space = 8 + Call::INIT_SPACE,
        seeds = [b"call", caller.key().as_ref(), &call_id.to_le_bytes()],
        bump
    )]
    pub call: Account<'info, Call>,
    #[account(
        init,
        payer = caller,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"pos", call.key().as_ref(), caller.key().as_ref()],
        bump
    )]
    pub caller_position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Bet<'info> {
    #[account(mut)]
    pub bettor: Signer<'info>,
    #[account(mut)]
    pub call: Account<'info, Call>,
    #[account(
        init_if_needed,
        payer = bettor,
        space = 8 + Position::INIT_SPACE,
        seeds = [b"pos", call.key().as_ref(), bettor.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    pub settler: Signer<'info>,
    #[account(mut)]
    pub call: Account<'info, Call>,
    #[account(
        mut,
        seeds = [b"caller", call.caller.as_ref()],
        bump = caller_record.bump
    )]
    pub caller_record: Account<'info, CallerRecord>,
    /// Owner is checked by Account<PriceUpdateV2> (Pyth receiver program).
    pub price_update: Account<'info, PriceUpdateV2>,
}

#[derive(Accounts)]
pub struct VoidCall<'info> {
    pub anyone: Signer<'info>,
    #[account(mut)]
    pub call: Account<'info, Call>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(mut)]
    pub call: Account<'info, Call>,
    #[account(
        mut,
        seeds = [b"pos", call.key().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        has_one = call
    )]
    pub position: Account<'info, Position>,
}

#[account]
#[derive(InitSpace)]
pub struct CallerRecord {
    pub caller: Pubkey,
    pub calls: u64,
    pub wins: u64,
    pub losses: u64,
    pub total_bond_lost: u64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Call {
    pub caller: Pubkey,
    pub id: u64,
    pub asset: Asset,
    pub above: bool,
    /// USD, 8 decimals.
    pub target_price: u64,
    pub deadline: i64,
    pub bond: u64,
    /// Includes the caller's bond.
    pub with_total: u64,
    pub against_total: u64,
    pub status: Status,
    /// Caller fee in lamports, fixed at settle (only when the call is right).
    pub fee: u64,
    pub settle_price: u64,
    pub settle_time: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Position {
    pub call: Pubkey,
    pub owner: Pubkey,
    pub side: Side,
    pub amount: u64,
    pub claimed: bool,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Asset {
    Sol,
    Btc,
    Eth,
}

impl Asset {
    /// Pyth price feed ids (same on every cluster, receiver program).
    pub fn feed_hex(&self) -> &'static str {
        match self {
            Asset::Sol => "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
            Asset::Btc => "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
            Asset::Eth => "0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
        }
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Side {
    With,
    Against,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Status {
    Open,
    WithWon,
    AgainstWon,
    /// Everyone gets their stake back (empty winning side, or voided).
    Refund,
}

#[error_code]
pub enum KalledError {
    #[msg("Bond is below the minimum")]
    BondTooSmall,
    #[msg("Bet is below the minimum")]
    BetTooSmall,
    #[msg("Target price must be positive")]
    BadTarget,
    #[msg("Deadline must be at least 60s in the future")]
    DeadlineTooSoon,
    #[msg("call_id must equal the caller's next call number")]
    WrongCallId,
    #[msg("Call is not open")]
    NotOpen,
    #[msg("Betting is closed: deadline has passed")]
    BettingClosed,
    #[msg("A caller cannot bet AGAINST their own call")]
    CallerCannotFadeOwnCall,
    #[msg("You already hold a position on the other side of this call")]
    SideMismatch,
    #[msg("Deadline has not passed yet")]
    TooEarlyToSettle,
    #[msg("Price update is not fully verified")]
    PriceNotFullyVerified,
    #[msg("Price update is for the wrong asset")]
    WrongPriceFeed,
    #[msg("Price was published before the deadline")]
    PriceBeforeDeadline,
    #[msg("Price was published too long after the deadline")]
    PriceTooOld,
    #[msg("Price is not positive or out of range")]
    BadPrice,
    #[msg("Price confidence interval is too wide")]
    PriceTooUncertain,
    #[msg("Call is not settled yet")]
    NotSettled,
    #[msg("Position already claimed")]
    AlreadyClaimed,
    #[msg("Nothing to claim for this position")]
    NothingToClaim,
    #[msg("Too early to void this call")]
    TooEarlyToVoid,
    #[msg("Call account would drop below rent exemption")]
    VaultUnderfunded,
    #[msg("Arithmetic overflow")]
    MathOverflow,
}
