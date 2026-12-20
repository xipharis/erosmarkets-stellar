/** The seven strokes of /brand/eros-markets-mark-on-dark.svg, paired around the orange bar. */
export function PageLoading({ title = "Loading" }: { title?: string }) {
  return (
    <main className="page-loading">
      <span role="status" className="sr-only">{title}</span>
      <svg aria-hidden className="eros-loader" viewBox="0 0 76 76" width="64" height="64" fill="var(--color-fg)">
        <g>
          <rect width="76" height="7" />
          <rect y="69" width="76" height="7" />
        </g>
        <g>
          <rect y="11" width="64" height="7" />
          <rect y="58" width="64" height="7" />
        </g>
        <g>
          <rect y="22" width="22" height="7" />
          <rect y="47" width="22" height="7" />
        </g>
        <rect y="33.5" width="50" height="9" fill="var(--color-signal)" />
      </svg>
    </main>
  );
}
