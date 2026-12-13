export const MoodMark = ({ className }: { className?: string }) => (
  <svg viewBox='212 277 600 485' aria-hidden='true' className={className}>
    <path
      d='M262 712V452a125 125 0 0 1 250 0v260M512 452a125 125 0 0 1 250 0v260'
      fill='none'
      stroke='currentColor'
      strokeWidth={90}
      strokeLinejoin='round'
    />
    <circle cx={762} cy={712} r={45} fill='var(--signal)' />
  </svg>
)
