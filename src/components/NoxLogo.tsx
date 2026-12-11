// Nox mark: a crescent moon opening to the upper right, with two clock ticks
// for the overnight gap between a late close and an early open.
// Uses currentColor so it follows the accent: #2447B8 in light, #8FB0FF in dark.
export function NoxLogo({ className = "h-7 w-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true" focusable="false">
      <path d="M34.4 8.12A24 24 0 1 0 53.543 42.578A20 20 0 0 1 34.4 8.12Z" fill="currentColor" />
      <rect x="37" y="19" width="4.5" height="11" rx="2.25" fill="currentColor" />
      <rect x="44" y="31" width="11" height="4.5" rx="2.25" fill="currentColor" />
    </svg>
  );
}
