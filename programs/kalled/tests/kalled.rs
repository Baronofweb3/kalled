//! Integration tests: run the compiled program (target/deploy/kalled.so) in LiteSVM.
//! Build first:  anchor build   then:  cargo test -p kalled
//! Time is controlled via the Clock sysvar; Pyth prices are planted as accounts owned
//! by the real Pyth receiver program id, so the program's owner/feed/time checks all run.

use anchor_lang::{
    prelude::Pubkey, system_program, AccountDeserialize, AccountSerialize, InstructionData,
    ToAccountMetas,
};
use kalled::{Asset, Call, CallerRecord, Position, Side, Status};
use litesvm::LiteSVM;
use pyth_solana_receiver_sdk::price_update::{get_feed_id_from_hex, PriceFeedMessage, PriceUpdateV2, VerificationLevel};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::Instruction;
use solana_keypair::Keypair;
use solana_signer::Signer;
use solana_transaction::Transaction;

const SOL: u64 = 1_000_000_000;
const T0: i64 = 1_000_000;
const HOUR: i64 = 3600;
const USD150: u64 = 150 * 100_000_000; // 8 decimals

struct Env {
    svm: LiteSVM,
    relayer: Keypair, // pays fees so claimers' balance deltas are exact
    price: Pubkey,
}

fn dup(k: &Keypair) -> Keypair {
    Keypair::try_from(k.to_bytes().as_slice()).unwrap()
}

fn pk(k: &Keypair) -> Pubkey {
    k.pubkey()
}

fn set_time(svm: &mut LiteSVM, t: i64) {
    svm.set_sysvar::<Clock>(&Clock {
        slot: 1,
        epoch_start_timestamp: 0,
        epoch: 0,
        leader_schedule_epoch: 0,
        unix_timestamp: t,
    });
}

fn env() -> Env {
    let mut svm = LiteSVM::new();
    svm.add_program_from_file(kalled::ID, "../../target/deploy/kalled.so")
        .expect("run `anchor build` first");
    set_time(&mut svm, T0);
    let relayer = Keypair::new();
    svm.airdrop(&pk(&relayer), 1000 * SOL).unwrap();
    Env { svm, relayer, price: Pubkey::new_unique() }
}

fn funded(e: &mut Env, sol: u64) -> Keypair {
    let k = Keypair::new();
    e.svm.airdrop(&pk(&k), sol * SOL).unwrap();
    k
}

fn send(e: &mut Env, ix: Instruction, signers: &[&Keypair]) -> Result<(), String> {
    e.svm.expire_blockhash(); // identical txs (double claim) must not dedupe
    let mut all: Vec<&dyn Signer> = vec![&e.relayer];
    for s in signers {
        all.push(*s);
    }
    let tx = Transaction::new_signed_with_payer(
        &[ix],
        Some(&pk(&e.relayer)),
        &all,
        e.svm.latest_blockhash(),
    );
    match e.svm.send_transaction(tx) {
        Ok(_) => Ok(()),
        Err(f) => Err(f.meta.logs.join("\n")),
    }
}

/// Several instructions in ONE transaction (what the app's Refund button sends: void, then claim).
fn send_many(e: &mut Env, ixs: &[Instruction], signers: &[&Keypair]) -> Result<(), String> {
    e.svm.expire_blockhash();
    let mut all: Vec<&dyn Signer> = vec![&e.relayer];
    for s in signers {
        all.push(*s);
    }
    let tx = Transaction::new_signed_with_payer(ixs, Some(&pk(&e.relayer)), &all, e.svm.latest_blockhash());
    match e.svm.send_transaction(tx) {
        Ok(_) => Ok(()),
        Err(f) => Err(f.meta.logs.join("\n")),
    }
}

fn expect_ok(r: Result<(), String>) {
    if let Err(logs) = r {
        panic!("expected success, got:\n{logs}");
    }
}

fn expect_err(r: Result<(), String>, code: &str) {
    match r {
        Ok(()) => panic!("expected error {code}, but the transaction succeeded"),
        Err(logs) => assert!(
            logs.contains(&format!("Error Code: {code}")),
            "expected error {code}, got:\n{logs}"
        ),
    }
}

// ---------- PDAs ----------
fn record_pda(caller: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"caller", caller.as_ref()], &kalled::ID).0
}
fn call_pda(caller: &Pubkey, id: u64) -> Pubkey {
    Pubkey::find_program_address(&[b"call", caller.as_ref(), &id.to_le_bytes()], &kalled::ID).0
}
fn pos_pda(call: &Pubkey, owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[b"pos", call.as_ref(), owner.as_ref()], &kalled::ID).0
}

// ---------- instruction builders ----------
fn create_call_ix(caller: &Pubkey, id: u64, asset: Asset, above: bool, target: u64, deadline: i64, bond: u64) -> Instruction {
    let call = call_pda(caller, id);
    Instruction {
        program_id: kalled::ID,
        accounts: kalled::accounts::CreateCall {
            caller: *caller,
            caller_record: record_pda(caller),
            call,
            caller_position: pos_pda(&call, caller),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: kalled::instruction::CreateCall { call_id: id, asset, above, target_price: target, deadline, bond }.data(),
    }
}
fn bet_ix(bettor: &Pubkey, call: &Pubkey, side: Side, amount: u64) -> Instruction {
    Instruction {
        program_id: kalled::ID,
        accounts: kalled::accounts::Bet {
            bettor: *bettor,
            call: *call,
            position: pos_pda(call, bettor),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
        data: kalled::instruction::Bet { side, amount }.data(),
    }
}
fn settle_ix(settler: &Pubkey, caller: &Pubkey, call: &Pubkey, price: &Pubkey) -> Instruction {
    Instruction {
        program_id: kalled::ID,
        accounts: kalled::accounts::Settle {
            settler: *settler,
            call: *call,
            caller_record: record_pda(caller),
            price_update: *price,
        }
        .to_account_metas(None),
        data: kalled::instruction::Settle {}.data(),
    }
}
fn claim_ix(owner: &Pubkey, call: &Pubkey) -> Instruction {
    Instruction {
        program_id: kalled::ID,
        accounts: kalled::accounts::Claim { owner: *owner, call: *call, position: pos_pda(call, owner) }
            .to_account_metas(None),
        data: kalled::instruction::Claim {}.data(),
    }
}
fn void_ix(anyone: &Pubkey, call: &Pubkey) -> Instruction {
    Instruction {
        program_id: kalled::ID,
        accounts: kalled::accounts::VoidCall { anyone: *anyone, call: *call }.to_account_metas(None),
        data: kalled::instruction::VoidCall {}.data(),
    }
}

// ---------- state readers ----------
fn read<T: AccountDeserialize>(e: &Env, k: &Pubkey) -> T {
    let a = e.svm.get_account(k).expect("account missing");
    T::try_deserialize(&mut a.data.as_slice()).unwrap()
}
fn bal(e: &Env, k: &Pubkey) -> u64 {
    e.svm.get_balance(k).unwrap_or(0)
}

// ---------- Pyth mock ----------
const SOL_FEED: &str = "0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const BTC_FEED: &str = "0xe62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43";

fn put_price(e: &mut Env, feed: &str, price: i64, conf: u64, expo: i32, publish_time: i64, level: VerificationLevel) {
    let upd = PriceUpdateV2 {
        write_authority: Pubkey::default(),
        verification_level: level,
        price_message: PriceFeedMessage {
            feed_id: get_feed_id_from_hex(feed).unwrap(),
            price,
            conf,
            exponent: expo,
            publish_time,
            prev_publish_time: publish_time - 1,
            ema_price: price,
            ema_conf: conf,
        },
        posted_slot: 1,
    };
    let mut data = Vec::new();
    upd.try_serialize(&mut data).unwrap();
    e.svm
        .set_account(
            e.price,
            Account { lamports: 10_000_000, data, owner: pyth_solana_receiver_sdk::ID, executable: false, rent_epoch: 0 },
        )
        .unwrap();
}

/// $usd with Pyth's usual exponent -8.
fn usd(d: i64) -> i64 {
    d * 100_000_000
}

// ---------- scenario setup ----------
struct S {
    e: Env,
    caller: Keypair,
    call: Pubkey,
    deadline: i64,
}

/// Caller bonds 1 SOL on "SOL above $150" with a 1h deadline.
fn scenario() -> S {
    let mut e = env();
    let caller = funded(&mut e, 10);
    let deadline = T0 + HOUR;
    expect_ok(send(&mut e, create_call_ix(&pk(&caller), 0, Asset::Sol, true, USD150, deadline, SOL), &[&caller]));
    let call = call_pda(&pk(&caller), 0);
    S { e, caller, call, deadline }
}

fn bet(s: &mut S, who: &Keypair, side: Side, amount: u64) {
    let ix = bet_ix(&pk(who), &s.call, side, amount);
    expect_ok(send(&mut s.e, ix, &[who]));
}

fn settle_at(s: &mut S, feed: &str, price_usd: i64, publish_offset: i64) -> Result<(), String> {
    set_time(&mut s.e.svm, s.deadline + 20);
    put_price(&mut s.e, feed, usd(price_usd), 1_000_000, -8, s.deadline + publish_offset, VerificationLevel::Full);
    let settler = Keypair::new();
    let ix = settle_ix(&pk(&settler), &pk(&s.caller), &s.call, &s.e.price);
    send(&mut s.e, ix, &[&settler])
}

fn claim(s: &mut S, who: &Keypair) -> Result<u64, String> {
    let before = bal(&s.e, &pk(who));
    let ix = claim_ix(&pk(who), &s.call);
    send(&mut s.e, ix, &[who])?;
    Ok(bal(&s.e, &pk(who)) - before)
}

// =====================================================================
// 1. RIGHT CALL
// =====================================================================
#[test]
fn right_call_pays_with_side_and_caller_fee() {
    let mut s = scenario();
    let w = funded(&mut s.e, 5);
    let x = funded(&mut s.e, 5);
    let y = funded(&mut s.e, 5);
    bet(&mut s, &w, Side::With, SOL); //     WITH  = bond 1 + 1 = 2 SOL
    bet(&mut s, &x, Side::Against, 2 * SOL); // AGAINST = 2 + 1 = 3 SOL
    bet(&mut s, &y, Side::Against, SOL);
    expect_ok(settle_at(&mut s, SOL_FEED, 160, 10)); // $160 > $150 target: caller is right

    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::WithWon);
    assert_eq!(call.fee, 60_000_000); // 2% of 3 SOL
    assert_eq!(call.settle_price, 160 * 100_000_000);

    // distributable = 3 SOL - fee = 2.94 SOL, split 1:1 between caller bond and W
    let caller_k = dup(&s.caller);
    assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL + 1_470_000_000 + 60_000_000);
    assert_eq!(claim(&mut s, &w).unwrap(), SOL + 1_470_000_000);
    // losers get nothing
    expect_err(claim(&mut s, &x).map(|_| ()), "NothingToClaim");
    expect_err(claim(&mut s, &y).map(|_| ()), "NothingToClaim");
    // vault holds only rent now (5 SOL paid out exactly, floor dust 0 here)
    let rent = s.e.svm.minimum_balance_for_rent_exemption(s.e.svm.get_account(&s.call).unwrap().data.len());
    assert_eq!(bal(&s.e, &s.call), rent);

    let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (1, 1, 0, 0));
}

// =====================================================================
// 2. WRONG CALL
// =====================================================================
#[test]
fn wrong_call_bond_and_with_pool_go_to_against_pro_rata() {
    let mut s = scenario();
    let w = funded(&mut s.e, 5);
    let x = funded(&mut s.e, 5);
    let y = funded(&mut s.e, 5);
    bet(&mut s, &w, Side::With, SOL); //     WITH = 2 SOL (bond + W)
    bet(&mut s, &x, Side::Against, 2 * SOL); // AGAINST = 3 SOL
    bet(&mut s, &y, Side::Against, SOL);
    expect_ok(settle_at(&mut s, SOL_FEED, 140, 10)); // $140 < $150: caller is wrong

    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::AgainstWon);
    assert_eq!(call.fee, 0);

    // X: 2 + floor(2 * 2 / 3) = 2 + 1.333333333 ; Y: 1 + floor(2 * 1 / 3) = 1 + 0.666666666
    assert_eq!(claim(&mut s, &x).unwrap(), 2 * SOL + 1_333_333_333);
    assert_eq!(claim(&mut s, &y).unwrap(), SOL + 666_666_666);
    // WITH side (including the caller's bond) gets nothing
    let caller_k = dup(&s.caller);
    expect_err(claim(&mut s, &caller_k).map(|_| ()), "NothingToClaim");
    expect_err(claim(&mut s, &w).map(|_| ()), "NothingToClaim");
    // 1 lamport of floor dust stays in the call account (never paid out, never negative)
    let rent = s.e.svm.minimum_balance_for_rent_exemption(s.e.svm.get_account(&s.call).unwrap().data.len());
    assert_eq!(bal(&s.e, &s.call), rent + 1);

    let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (1, 0, 1, SOL));
}

// =====================================================================
// 3. NOBODY ON ONE SIDE: REFUND
// =====================================================================
#[test]
fn wrong_call_with_nobody_against_refunds_everyone() {
    let mut s = scenario();
    let w = funded(&mut s.e, 5);
    bet(&mut s, &w, Side::With, SOL);
    expect_ok(settle_at(&mut s, SOL_FEED, 140, 10)); // wrong, but AGAINST pool is empty

    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::Refund);
    let caller_k = dup(&s.caller);
    assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL); // bond back
    assert_eq!(claim(&mut s, &w).unwrap(), SOL);
    let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
    // unchallenged: not a win, not a loss, no bond lost; the call itself still counts as made
    assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (1, 0, 0, 0));
}

#[test]
fn right_call_with_nobody_against_returns_stakes_and_no_fee() {
    let mut s = scenario();
    let w = funded(&mut s.e, 5);
    bet(&mut s, &w, Side::With, SOL);
    expect_ok(settle_at(&mut s, SOL_FEED, 160, 10));
    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::Refund); // nothing was at risk, so nobody "won"
    assert_eq!(call.fee, 0);
    let caller_k = dup(&s.caller);
    assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL);
    assert_eq!(claim(&mut s, &w).unwrap(), SOL);
    let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (1, 0, 0, 0));
}

#[test]
fn bond_only_call_nobody_else_refunds_bond_and_records_nothing() {
    for (price, label) in [(160, "right"), (140, "wrong")] {
        let mut s = scenario(); // caller bonds 1 SOL, nobody else shows up
        expect_ok(settle_at(&mut s, SOL_FEED, price, 10));
        let call: Call = read(&s.e, &s.call);
        assert!(call.status == Status::Refund, "{label} call");
        let caller_k = dup(&s.caller);
        assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL, "{label} call: bond back in full");
        let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
        assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (1, 0, 0, 0), "{label} call");
    }
}

#[test]
fn unchallenged_calls_cannot_farm_a_record_but_challenged_ones_still_count() {
    let mut e = env();
    let caller = funded(&mut e, 30);
    let challenger = funded(&mut e, 10);
    let d = T0 + HOUR;
    // three easy unchallenged "SOL above $1" calls (all would be right)
    for id in 0..3u64 {
        expect_ok(send(&mut e, create_call_ix(&pk(&caller), id, Asset::Sol, true, 100_000_000, d, SOL), &[&caller]));
    }
    // one challenged call (id 3): challenger bets AGAINST, call is right
    expect_ok(send(&mut e, create_call_ix(&pk(&caller), 3, Asset::Sol, true, 100_000_000, d, SOL), &[&caller]));
    let c3 = call_pda(&pk(&caller), 3);
    expect_ok(send(&mut e, bet_ix(&pk(&challenger), &c3, Side::Against, SOL), &[&challenger]));

    set_time(&mut e.svm, d + 20);
    put_price(&mut e, SOL_FEED, usd(160), 1_000_000, -8, d + 10, VerificationLevel::Full);
    let price_key = e.price;
    let st = Keypair::new();
    for id in 0..4u64 {
        let c = call_pda(&pk(&caller), id);
        expect_ok(send(&mut e, settle_ix(&pk(&st), &pk(&caller), &c, &price_key), &[&st]));
    }
    for id in 0..3u64 {
        let call: Call = read(&e, &call_pda(&pk(&caller), id));
        assert!(call.status == Status::Refund, "call {id}");
    }
    let call3: Call = read(&e, &c3);
    assert!(call3.status == Status::WithWon);
    let rec: CallerRecord = read(&e, &record_pda(&pk(&caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses, rec.total_bond_lost), (4, 1, 0, 0)); // only the challenged call is a win
}

// =====================================================================
// 4. LATE BET REFUSED (+ related bet guards)
// =====================================================================
#[test]
fn late_bet_refused() {
    let mut s = scenario();
    let x = funded(&mut s.e, 5);
    // last second before the deadline still works
    set_time(&mut s.e.svm, s.deadline - 1);
    bet(&mut s, &x, Side::Against, SOL);
    // at the deadline it is closed
    set_time(&mut s.e.svm, s.deadline);
    let ix = bet_ix(&pk(&x), &s.call, Side::Against, SOL);
    expect_err(send(&mut s.e, ix, &[&x]), "BettingClosed");
    // and well after
    set_time(&mut s.e.svm, s.deadline + 1000);
    let w = funded(&mut s.e, 5);
    let ix = bet_ix(&pk(&w), &s.call, Side::With, SOL);
    expect_err(send(&mut s.e, ix, &[&w]), "BettingClosed");
    let call: Call = read(&s.e, &s.call);
    assert_eq!(call.against_total, SOL); // only the on-time bet counted
}

#[test]
fn caller_cannot_bet_against_own_call() {
    let mut s = scenario();
    let ix = bet_ix(&pk(&s.caller), &s.call, Side::Against, SOL);
    let caller_k = dup(&s.caller);
    expect_err(send(&mut s.e, ix, &[&caller_k]), "CallerCannotFadeOwnCall");
    // caller adding to their own WITH side is fine
    let ix = bet_ix(&pk(&s.caller), &s.call, Side::With, SOL);
    expect_ok(send(&mut s.e, ix, &[&caller_k]));
    let call: Call = read(&s.e, &s.call);
    assert_eq!(call.with_total, 2 * SOL);
    let p: Position = read(&s.e, &pos_pda(&s.call, &pk(&s.caller)));
    assert_eq!(p.amount, 2 * SOL);
}

#[test]
fn cannot_hold_both_sides() {
    let mut s = scenario();
    let x = funded(&mut s.e, 5);
    bet(&mut s, &x, Side::Against, SOL);
    let ix = bet_ix(&pk(&x), &s.call, Side::With, SOL);
    expect_err(send(&mut s.e, ix, &[&x]), "SideMismatch");
}

#[test]
fn bond_below_minimum_refused() {
    let mut e = env();
    let caller = funded(&mut e, 10);
    let ix = create_call_ix(&pk(&caller), 0, Asset::Sol, true, USD150, T0 + HOUR, 99_999_999);
    expect_err(send(&mut e, ix, &[&caller]), "BondTooSmall");
}

// =====================================================================
// 5. STALE / EARLY / BAD PRICE REFUSED
// =====================================================================
#[test]
fn settle_before_deadline_refused() {
    let mut s = scenario();
    set_time(&mut s.e.svm, s.deadline - 1);
    put_price(&mut s.e, SOL_FEED, usd(160), 1_000_000, -8, s.deadline - 1, VerificationLevel::Full);
    let settler = Keypair::new();
    let ix = settle_ix(&pk(&settler), &pk(&s.caller), &s.call, &s.e.price);
    expect_err(send(&mut s.e, ix, &[&settler]), "TooEarlyToSettle");
}

#[test]
fn stale_price_published_before_deadline_refused() {
    let mut s = scenario();
    // clock is past the deadline, but the price was published 5s BEFORE it
    expect_err(settle_at(&mut s, SOL_FEED, 160, -5), "PriceBeforeDeadline");
    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::Open); // nothing was decided
}

#[test]
fn price_published_too_long_after_deadline_refused() {
    let mut s = scenario();
    expect_err(settle_at(&mut s, SOL_FEED, 160, 301), "PriceTooOld"); // window is 300s
    // the edge is inclusive: exactly deadline + 300 is accepted
    expect_ok(settle_at(&mut s, SOL_FEED, 160, 300));
}

#[test]
fn wrong_asset_unverified_and_noisy_prices_refused() {
    let mut s = scenario();
    // BTC price for a SOL call
    expect_err(settle_at(&mut s, BTC_FEED, 160, 10), "WrongPriceFeed");
    // partially verified update
    set_time(&mut s.e.svm, s.deadline + 20);
    put_price(&mut s.e, SOL_FEED, usd(160), 1_000_000, -8, s.deadline + 10, VerificationLevel::Partial { num_signatures: 3 });
    let settler = Keypair::new();
    let ix = settle_ix(&pk(&settler), &pk(&s.caller), &s.call, &s.e.price);
    expect_err(send(&mut s.e, ix, &[&settler]), "PriceNotFullyVerified");
    // confidence interval wider than 1% of price ($160 -> conf must be <= $1.60)
    put_price(&mut s.e, SOL_FEED, usd(160), usd(2) as u64, -8, s.deadline + 10, VerificationLevel::Full);
    let ix = settle_ix(&pk(&settler), &pk(&s.caller), &s.call, &s.e.price);
    expect_err(send(&mut s.e, ix, &[&settler]), "PriceTooUncertain");
}

#[test]
fn price_account_not_owned_by_pyth_refused() {
    let mut s = scenario();
    set_time(&mut s.e.svm, s.deadline + 20);
    put_price(&mut s.e, SOL_FEED, usd(160), 1_000_000, -8, s.deadline + 10, VerificationLevel::Full);
    let mut a = s.e.svm.get_account(&s.e.price).unwrap();
    a.owner = system_program::ID; // attacker-forged price account
    s.e.svm.set_account(s.e.price, a).unwrap();
    let settler = Keypair::new();
    let ix = settle_ix(&pk(&settler), &pk(&s.caller), &s.call, &s.e.price);
    assert!(send(&mut s.e, ix, &[&settler]).is_err());
    let call: Call = read(&s.e, &s.call);
    assert!(call.status == Status::Open);
}

#[test]
fn settle_twice_refused() {
    let mut s = scenario();
    expect_ok(settle_at(&mut s, SOL_FEED, 160, 10));
    expect_err(settle_at(&mut s, SOL_FEED, 140, 11), "NotOpen");
}

// =====================================================================
// 6. DOUBLE CLAIM REFUSED
// =====================================================================
#[test]
fn double_claim_refused() {
    let mut s = scenario();
    let x = funded(&mut s.e, 5);
    bet(&mut s, &x, Side::Against, SOL);
    expect_ok(settle_at(&mut s, SOL_FEED, 140, 10)); // wrong call: X wins bond + WITH pool
    let first = claim(&mut s, &x).unwrap();
    assert_eq!(first, SOL + SOL); // own stake + bond (only WITH staker)
    let vault_after_first = bal(&s.e, &s.call);
    expect_err(claim(&mut s, &x).map(|_| ()), "AlreadyClaimed");
    assert_eq!(bal(&s.e, &s.call), vault_after_first); // nothing moved on the 2nd try
}

#[test]
fn claim_before_settlement_refused() {
    let mut s = scenario();
    let caller_k = dup(&s.caller);
    expect_err(claim(&mut s, &caller_k).map(|_| ()), "NotSettled");
}

// =====================================================================
// VOID: nobody settles, funds must not be stuck
// =====================================================================
#[test]
fn unsettled_call_can_be_voided_after_24h_and_refunds_everyone() {
    let mut s = scenario();
    let x = funded(&mut s.e, 5);
    bet(&mut s, &x, Side::Against, 2 * SOL);
    let anyone = Keypair::new();
    // too early
    set_time(&mut s.e.svm, s.deadline + 86_399);
    expect_err(send(&mut s.e, void_ix(&pk(&anyone), &s.call), &[&anyone]), "TooEarlyToVoid");
    // after 24h
    set_time(&mut s.e.svm, s.deadline + 86_400);
    expect_ok(send(&mut s.e, void_ix(&pk(&anyone), &s.call), &[&anyone]));
    assert_eq!(claim(&mut s, &x).unwrap(), 2 * SOL);
    let caller_k = dup(&s.caller);
    assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL);
    // record is untouched by a void
    let rec: CallerRecord = read(&s.e, &record_pda(&pk(&s.caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses), (1, 0, 0));
}

// =====================================================================
// maths: price scaling for other exponents + second call id
// =====================================================================
#[test]
fn price_exponents_and_call_numbering() {
    let mut e = env();
    let caller = funded(&mut e, 20);
    let d = T0 + HOUR;
    // wrong id is refused, ids must count 0,1,2...
    expect_err(
        send(&mut e, create_call_ix(&pk(&caller), 5, Asset::Btc, false, 1, d, SOL), &[&caller]),
        "WrongCallId",
    );
    expect_ok(send(&mut e, create_call_ix(&pk(&caller), 0, Asset::Btc, false, 100_000 * 100_000_000, d, SOL), &[&caller]));
    expect_ok(send(&mut e, create_call_ix(&pk(&caller), 1, Asset::Eth, true, 3_000 * 100_000_000, d, SOL), &[&caller]));
    // BTC "below $100k" settled with an exponent -5 price of $95,000.12345
    let call0 = call_pda(&pk(&caller), 0);
    set_time(&mut e.svm, d + 5);
    put_price(&mut e, BTC_FEED, 9_500_012_345, 100, -5, d + 1, VerificationLevel::Full);
    let st = Keypair::new();
    let price_key = e.price;
    expect_ok(send(&mut e, settle_ix(&pk(&st), &pk(&caller), &call0, &price_key), &[&st]));
    let c: Call = read(&e, &call0);
    assert!(c.status == Status::Refund); // right (below $100k) but unchallenged: stakes returned
    assert_eq!(c.settle_price, 9_500_012_345_000); // $95,000.12345 -> 8 decimals, exact
    let rec: CallerRecord = read(&e, &record_pda(&pk(&caller)));
    assert_eq!((rec.calls, rec.wins, rec.losses), (2, 0, 0)); // unchallenged: no win recorded
}

// =====================================================================
// REFUND BUTTON: one transaction voids an abandoned call and pays the clicker's stake back
// =====================================================================
#[test]
fn refund_button_voids_and_claims_in_one_transaction() {
    let mut s = scenario();
    let x = funded(&mut s.e, 5);
    let y = funded(&mut s.e, 5);
    bet(&mut s, &x, Side::Against, 2 * SOL);
    bet(&mut s, &y, Side::With, SOL);

    // too early: the whole transaction fails and nothing moves (void is rejected, so the claim never runs)
    set_time(&mut s.e.svm, s.deadline + 86_399);
    let before = bal(&s.e, &pk(&x));
    expect_err(send_many(&mut s.e, &[void_ix(&pk(&x), &s.call), claim_ix(&pk(&x), &s.call)], &[&x]), "TooEarlyToVoid");
    assert_eq!(bal(&s.e, &pk(&x)), before);
    let c: Call = read(&s.e, &s.call);
    assert!(c.status == Status::Open);

    // at deadline + 24h: one click voids the call AND pays x's own stake back
    set_time(&mut s.e.svm, s.deadline + 86_400);
    expect_ok(send_many(&mut s.e, &[void_ix(&pk(&x), &s.call), claim_ix(&pk(&x), &s.call)], &[&x]));
    assert_eq!(bal(&s.e, &pk(&x)) - before, 2 * SOL);
    let c: Call = read(&s.e, &s.call);
    assert!(c.status == Status::Refund);

    // everyone else just claims (the call is already voided); a second void would be refused
    assert_eq!(claim(&mut s, &y).unwrap(), SOL);
    let caller_k = dup(&s.caller);
    assert_eq!(claim(&mut s, &caller_k).unwrap(), SOL);
    expect_err(send_many(&mut s.e, &[void_ix(&pk(&x), &s.call)], &[&x]), "NotOpen");
    // x cannot be paid twice
    expect_err(claim(&mut s, &x).map(|_| ()), "AlreadyClaimed");
    // nothing but rent is left in the call account
    let rent = s.e.svm.minimum_balance_for_rent_exemption(s.e.svm.get_account(&s.call).unwrap().data.len());
    assert_eq!(bal(&s.e, &s.call), rent);
}
