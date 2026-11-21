/** The scanning loader: a small ghost that bobs next to the words. The words come first; the ghost is decoration (hidden from screen readers). */
export function ScanLoader({ label, className = '' }: { label: string; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`} data-testid="scan-loader">
      <svg className="hc-bob" width="20" height="20" viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden="true">
        <path fill="currentColor" d="M2 0h6v1h1v1h1v7H9V8H8v1H7V8H6v1H4V8H3v1H2V8H1v1H0V2h1V1h1z" />
        <rect x="3" y="3" width="1" height="2" className="fill-background" />
        <rect x="6" y="3" width="1" height="2" className="fill-background" />
      </svg>
      <span>{label}</span>
    </span>
  );
}
