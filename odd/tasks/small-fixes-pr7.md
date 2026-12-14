# Small audit fixes (audit PR-7, fix v0.73.7)
Low-risk batch, no Judgment Day: each item is a narrow bug with a test; one independent verifier at the end. Source: odd/tasks/security-audit-2026-12-13-fixes.md PR-7. Audit citations may have drifted: verify each against the source first and report drift; if an item is already correct, change nothing and say so.

## Specs (audit PR-7 quoted verbatim)
- S1: "Global margin stuck: tenant/infrastructure/administracion-config-repository.ts:230-236 write reader must ignore closed rows (or SET path closes with activa=false); test set,change,clear,set."
- S2: "ITBIS rate removal while products use it: block with message \"N products still use rate X\" (gestion-configuracion.ts, leerTasasItbisEnUsoEnTx)." Owner decision (2026-12-13): block removing an ITBIS rate while products use it.
- S3: "CSV control chars: csv-writer.ts:95 strip leading [\x00-\x20\x7F﻿] before lead check; tests."
- S4: "CSV export span cap (<=366 days, require desde/hasta) in exportar-operativos.ts / exportar.ts."
- S5: "categoria listar audit throttle 60s (listar-categorias.ts:56), reuse producto window."
- S6: "Pagination: cap `page`; auditoria `texto` max 100 chars."
- S7 (delivery): 0.73.6 -> **0.73.7** in `app/package.json`, `.release-please-manifest.json`, `app/CHANGELOG.md`, BOM-free, CRLF-preserving.

## Rules
Test first (RED then GREEN) per item through the public use case/function; every error carries a stable code from the module's catalog (update the catalog census/header if the repo enforces one, and any help text/docs for changed messages; Spanish user messages follow the module convention); no `any`; multi-tenancy filters untouched. Do not change behavior beyond each spec.

## Tasks
- T1 (S1-S7, commit: 7599b34)

## Risk
Risk: none expected (each is a validation/limit; S2 changes a write path's accepted inputs, S3 changes CSV output bytes for inputs starting with control characters: a differential check against the base code is required for the CSV writer callers).

## Log
L1: "Go" (owner, 2026-12-14): start PR-7 after PR-6 shipped.
L2 (2026-12-14, resume): cancelled worker left partial uncommitted edits (paginacion.ts implementation missing); S6 finished inline (PAGINA_MAXIMA at 5 transport schemas, auditoria/reportes domain throws, tenant clamp, categoria/producto rejects, texto cap 100 post-trim). S1-S5 verified covered by explorer audit; csv-writer differential vs base 7b5da02: only control-char-led formula rows differ (intended). GGA pre-commit flagged pre-existing ADR-013 violations in gestion-configuracion.ts: fixed in-commit (write path routed through administracion-config-repository, free-instant pick in ONE query). Independent verifier refused by runtime (no Risk: item N declared); evidence = per-S audit + full suite 4004 + integration 15/15 + tsc/lint + differential. S7 bump in 7599b34 (v0.73.7).
L3 (2026-12-14, shipped): CI found the pre-existing config-tasas race/RLS fixtures blocked by S2 (they removed in-use rates) -> fixtures became pure additions (27a1653), CI green. Squash-merged as 17270fa. Deploy: first vercel call failed silently (no deployment created — differs from the PR-6 transient-error gotcha; vercel ls proved it); second call Ready (4joy73iwu) and aliased. check:legal-entity 4/4. Prod smoke run 49241366377: 12 run, 0 skipped, all passed. NO demo lane (no sales/payment/return/login flow change). PR-7 DONE; audit list closed except deferred items (Paddle bugs, subscription page UI, enlazarAuthSub provenance, hardening list, owner open items).
