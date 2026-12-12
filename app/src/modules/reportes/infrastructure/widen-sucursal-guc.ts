/**
 * @deprecated The branch-GUC widen/pin helpers now live in
 * `@/modules/tenant/infrastructure/widen-sucursal-guc` (shared by cliente, producto and
 * proveedor probes, not only reportes). This file is a pure re-export kept so existing
 * importers and `jest.mock` of the old path keep working. New code imports from tenant.
 */
export {
  conSucursalAmpliadaEnTx,
  conSucursalFijadaEnTx,
} from "@/modules/tenant/infrastructure/widen-sucursal-guc";
