export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <path d="M6 24 L13 9 L20 17 L26 6" fill="none" className="stroke-star/50" strokeWidth="1.2" />
      <circle cx="6" cy="24" r="2" className="fill-text" />
      <circle cx="13" cy="9" r="2.2" className="fill-text" />
      <circle cx="20" cy="17" r="1.8" className="fill-text" />
      <circle cx="26" cy="6" r="3" className="fill-star" />
    </svg>
  );
}
