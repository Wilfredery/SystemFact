# DGII TXT: every split part reachable from the UI (audit PR-1, fix v0.73.1)
Source: odd/tasks/security-audit-2026-12-13-fixes.md PR-1. Branch fix/reportes-dgii-txt-partes. Risk: none (UI + a read-only action reusing the existing gate; no data, auth, contract or concurrency change).

## Specs
- S1: "descargue cada parte desde aquí" (fiscal-panel.tsx:184) must be true: when a DGII period splits into N>1 files the panel renders one download link per part, labelled "Parte i de N", each `construirHrefExportarTxt(seleccion, i)`.
- S2: When N=1 the panel keeps ONE link "Descargar TXT DGII" (no change) and does not claim several parts.
- S3: N comes from the SAME gate the download uses (`generarTxtReporte`), through a read action (Administrador-only, tenant tx); a refusal or error falls back to one link, never a fake count.
- S4: Part 1 href is unchanged (no `parte` param); parts >1 carry `parte=i`.

## Tasks
- T1 (S1,S2,S4): PanelDgiiTxt `cantidadArchivos` prop + test. 
- T2 (S3): `consultarCantidadArchivosTxtAction` + test. 
- T3: page.tsx wiring; lint, typecheck, tests; version bump 0.73.1; PR.

## Log
L1: Owner: "process step by step in the recommendation order as professional, recent and best practice, safe and security way." Audit finding: DGII TXT parts past the first have no link (fiscal-panel.tsx:176-184).
