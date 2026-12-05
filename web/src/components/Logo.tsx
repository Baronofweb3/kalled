// The ONLY place the brand artwork is used in the page chrome. Wordmark on normal screens; the square mark on
// small ones (<picture> loads only the one that applies). Files live in /public/brand.
import Link from "next/link";

export default function Logo({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="logo" aria-label="KALLED home">
      <picture>
        <source media="(max-width: 480px)" srcSet="/brand/kalled-mark.svg" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/kalled-wordmark.svg" alt="" width={139} height={24} />
      </picture>
    </Link>
  );
}
