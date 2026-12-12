/**
 * Streaming fallback while an authenticated page segment loads (renders inside
 * the app shell). A layout-SHAPED skeleton instead of a bare "Cargando…" text
 * flash (owner report, fluid-layout T7): the shape matches the common page
 * anatomy (heading + KPI strip + table), so navigation reads as progress, not
 * as a blank stall. The pulse is motion-safe: prefers-reduced-motion users get
 * a static skeleton.
 */
export default function AppLoading() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Cargando página"
      className="w-full px-6 py-10"
    >
      <div className="mb-6 flex flex-col gap-2">
        <div className="motion-safe:animate-pulse h-7 w-64 rounded-md bg-surface-muted" />
        <div className="motion-safe:animate-pulse h-4 w-96 rounded-md bg-surface-muted" />
      </div>
      <div className="mb-8 grid gap-3 sm:grid-cols-3">
        <div className="motion-safe:animate-pulse h-20 rounded-lg border border-line bg-surface-muted" />
        <div className="motion-safe:animate-pulse h-20 rounded-lg border border-line bg-surface-muted" />
        <div className="motion-safe:animate-pulse h-20 rounded-lg border border-line bg-surface-muted" />
      </div>
      <div className="rounded-lg border border-line">
        <div className="motion-safe:animate-pulse h-11 border-b border-line bg-surface-muted" />
        <div className="flex flex-col divide-y divide-line">
          <div className="motion-safe:animate-pulse h-14 bg-surface" />
          <div className="motion-safe:animate-pulse h-14 bg-surface" />
          <div className="motion-safe:animate-pulse h-14 bg-surface" />
          <div className="motion-safe:animate-pulse h-14 bg-surface" />
        </div>
      </div>
      <span className="sr-only">Cargando…</span>
    </div>
  );
}
