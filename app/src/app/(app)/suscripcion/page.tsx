/**
 * /suscripcion — FULLY HIDDEN this version (odd/tasks/ui-identity-arc.md S1, owner
 * decision 2026-12-15, overturning the 2026-12-13 "stays visible" decision). The
 * subscription/Paddle arc is parked to a future version, so the screen is unreachable:
 * the menu entry is gone and a direct visit lands on the dashboard. The
 * `suscripcion/exportar-datos` API route stays alive (data portability), and the
 * `modules/suscripciones` module is kept intact for the future re-enable.
 */

import { redirect } from "next/navigation";

export default function SuscripcionPage() {
  redirect("/dashboard");
}
