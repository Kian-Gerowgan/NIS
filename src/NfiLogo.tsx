// The NFI logo: the Nexium logo (ring and N) in the identity colour --nfi, with "NFI" and the full name beside it.
// The ring and the three shapes of the N are measured from the Nexium logo, including the round edge that trims the N.
// `emblem` shows only the ring and the N, for places too narrow for the name.
const C = 'rgb(var(--nfi))';
const Mark = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="621 489 690 690">
    <defs><clipPath id="nfi-n-clip"><circle cx="966" cy="834" r="252" /></clipPath></defs>
    <circle cx="966" cy="834" r="317.5" fill="none" stroke={C} strokeWidth="55" />
    <g clipPath="url(#nfi-n-clip)" fill={C}>
      <path d="M630 407L1250 1060L1173 1121L553 468Z" />
      <path d="M768 735L906 881V1200H768Z" />
      <path d="M1026 400H1162V923L1026 782Z" />
    </g>
  </svg>
);

export function NfiLogo({ className = '', emblem = false }: { className?: string; emblem?: boolean }) {
  if (emblem) return <svg viewBox="0 0 60 60" className={className} role="img" aria-label="NFI"><Mark size={60} /></svg>;
  const name = { fill: C, fontSize: 12, fontWeight: 500, letterSpacing: 0.8 } as const;
  return (
    <svg viewBox="0 0 203 60" className={className} role="img" aria-label="NFI – Nexium Financial Intelligence" style={{ fontFamily: "'IBM Plex Sans', system-ui, sans-serif" }}>
      <Mark size={60} />
      <text x="74" y="22" fontSize="24" fontWeight="700" letterSpacing="2" fill={C}>NFI</text>
      <text x="75" y="41" {...name}>NEXIUM FINANCIAL</text>
      <text x="75" y="56" {...name}>INTELLIGENCE</text>
    </svg>
  );
}
