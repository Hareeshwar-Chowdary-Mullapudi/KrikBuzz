const SIZES = { sm: 'size-7', md: 'size-10', lg: 'size-16 sm:size-20' }

/** Shield crest drawn from the team's colours (not an official logo). */
export default function TeamLogo({ team, size = 'md' }) {
  const [primary, accent, text] = team.colors
  return (
    <svg viewBox="0 0 48 52" aria-hidden className={`${SIZES[size]} shrink-0`}>
      <path d="M24 2 44 8v19c0 12-9 19-20 23C13 46 4 39 4 27V8z" fill={primary} stroke={accent} strokeWidth="2.5" />
      <path d="M5.5 33h37C39 41 32 46 24 49 16 46 9 41 5.5 33z" fill={accent} opacity="0.85" />
      <path d="M24 3.5 42.5 9v4L24 7.5 5.5 13V9z" fill="#fff" opacity="0.18" />
      <text
        x="24"
        y="27"
        textAnchor="middle"
        fill={text}
        fontSize={team.short.length > 3 ? 11 : 14}
        fontWeight="800"
        fontFamily="system-ui, sans-serif"
      >
        {team.short}
      </text>
    </svg>
  )
}
