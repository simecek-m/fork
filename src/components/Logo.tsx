// App logo: a trunk with two branches forming the letter F.
let uid = 0;

/** Small version (window title): solid black dots for legibility. */
export function LogoSmall({ size = 18 }: { size?: number }) {
  const id = `lg${uid++}`;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#8E6CFA" />
          <stop offset="1" stop-color="#4A2BB8" />
        </linearGradient>
      </defs>
      <rect x="0" y="0" width="100" height="100" rx="23" fill={`url(#${id})`} />
      <g transform="translate(9 7) scale(0.84)">
        <path d="M38 84 V24 M38 56 C38 42 50 37 59 25 M38 76 C38 66 46 61 55 53" fill="none" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M53.0 21.5 a8.5 8.5 0 1 0 17.0 0 a8.5 8.5 0 1 0 -17.0 0z M49.0 49.5 a8.5 8.5 0 1 0 17.0 0 a8.5 8.5 0 1 0 -17.0 0z M29.5 18 a8.5 8.5 0 1 0 17.0 0 a8.5 8.5 0 1 0 -17.0 0z" fill="#110E18" />
      </g>
    </svg>
  );
}

/** Large "graph background" version (welcome screen, About). */
export function LogoLarge({ size = 64 }: { size?: number }) {
  const n = uid++;
  const g = `lgg${n}`, c = `lgc${n}`, s = `lgs${n}`;
  const dots = ['M11.4 12', 'M11.4 88', 'M83.4 64', 'M83.4 10', 'M23.4 34'];
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#8E6CFA" />
          <stop offset="1" stop-color="#4A2BB8" />
        </linearGradient>
        <clipPath id={c}><rect x="0" y="0" width="100" height="100" rx="23" /></clipPath>
        <filter id={s} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="2.2" stdDeviation="2" flood-color="#1A0F40" flood-opacity=".35" />
        </filter>
      </defs>
      <rect x="0" y="0" width="100" height="100" rx="23" fill={`url(#${g})`} />
      <g clip-path={`url(#${c})`}>
        <path d="M14 -2 V102" stroke="#FFFFFF" stroke-opacity=".09" stroke-width="2" />
        <path d="M86 -2 V102" stroke="#FFFFFF" stroke-opacity=".09" stroke-width="2" />
        <path d="M14 70 C14 60 26 60 26 50 V-2" stroke="#FFFFFF" stroke-opacity=".07" stroke-width="2" fill="none" />
        <path d="M86 30 C86 40 74 40 74 50 V102" stroke="#FFFFFF" stroke-opacity=".07" stroke-width="2" fill="none" />
        {dots.map((m) => <path key={m} d={`${m} a2.6 2.6 0 1 0 5.2 0 a2.6 2.6 0 1 0 -5.2 0z`} fill="#FFFFFF" fill-opacity=".12" />)}
      </g>
      <g transform="translate(9 7) scale(0.84)">
        <g filter={`url(#${s})`}>
          <path d="M38 84 V24 M38 56 C38 42 50 37 59 25 M38 76 C38 66 46 61 55 53" fill="none" stroke="#FFFFFF" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M55.0 21.5 a6.5 6.5 0 1 0 13.0 0 a6.5 6.5 0 1 0 -13.0 0z M51.0 49.5 a6.5 6.5 0 1 0 13.0 0 a6.5 6.5 0 1 0 -13.0 0z M31.5 18 a6.5 6.5 0 1 0 13.0 0 a6.5 6.5 0 1 0 -13.0 0z" fill="#FFFFFF" stroke="#110E18" stroke-width="4.5" />
        </g>
      </g>
    </svg>
  );
}
