export default function Main({ narrow = false, children }: { narrow?: boolean; children: React.ReactNode }) {
  return <main id="main" className={narrow ? "narrow" : undefined}>{children}</main>;
}
