# legal-compliance-pages — privacy notice, terms and tracking rule (slice A of the legal-shielding plan)

Branch: `feature/legal-compliance-pages`. Slices B (provider DPAs, owner manual), C (data lifecycle) and D (accessibility CI) follow as separate features.
Source of requirements: Obsidian notes "Evitar demandas" (checklist), mapped to what SystemFact really needs (B2B, Dominican Republic, Ley 172-13, only strictly necessary auth cookies, no trackers, no runtime AI).

## Specs

- S1: "The option A sounds awesome to start." — Option A = "Draft /privacidad and /terminos in Spanish, add a login footer link, and write an ADR plus an AGENTS.md rule on tracking."
- S2: `/privacidad` and `/terminos` are public pages in Spanish, readable with and without a session. A logged-in user must NOT be redirected to `/dashboard` from them (unlike `/login`).
- S3: Each legal document carries a version and an effective date (checklist: "Guarda las versiones de tus textos legales ... `terms_v1.0`, `privacy_v1.0`"). The version lives in one pure constant so slice C can log acceptance against it.
- S4: The privacy notice states the real cookie posture: only strictly necessary Supabase auth cookies, no analytics/ads/trackers, no consent banner required. It names the roles: each company is the data controller of its clients' data; SystemFact is the processor for that data and the controller of its users' account data.
- S5: The terms limit liability and state that fiscal correctness (NCF, 607, 608) depends on the data the company enters (checklist: "Limitación de responsabilidad y jurisdicción").
- S6: The login page footer links to both documents.
- S7: AGENTS.md carries a binding rule: no analytics, pixels, session recorders or third-party scripts without a blocking consent banner and an updated privacy notice (checklist: "Banner de consentimiento bloqueante").
- S8: "Remember to take judgment day when its need it, before to implement remember to always check, recheck, audit and evaluate and if its need it use judgment day(u have my proval to use it)."
- S9: Owner communication stays in English; the legal texts shown in the app are Spanish (product language). Legal wording is a draft pending review by a Dominican lawyer; the legal entity data (legal name, RNC, address, contact email) is one constant the owner must fill before any deploy.

## Tasks

- [x] T1 (S3, S9) pure `legal` domain constants: document versions and legal entity placeholders + unit test. Route: inline. Commit: 9516e03
- [x] T2 (S2) proxy: open paths bypass the auth gate in both directions + test. Route: inline, independent verify (security item 2 — auth gate). Commit: 6b3acdb (own commit)
- [x] T3 (S2, S4, S5) `(legal)` route group: layout with `connection()` for the CSP nonce, `/privacidad`, `/terminos` pages + RTL specs. Route: inline. Commit: f77de38
- [x] T4 (S6) login footer links + spec. Route: inline. Commit: a7096dc
- [x] T5 (S1, S7) docs: ADR, AGENTS.md tracking rule, version bump 0.48.0 + changelog. Route: inline. Commit: this branch tip (ADR-022 is in the local-only docs/12)
- [ ] T6 (S8) judgment-day review of the legal wording and the proxy change before opening the PR. Route: judgment-day. Commit: n/a

## Log

- L1: "Ok, so now i'd like to take the chance to talk about cookies, cache, and everything to preventing a lawsuit, soo to get more context about these, check out C:\Users\Wilfr\OneDrive\Escritorio\Obsidia\Programmer and check, recheck the folders from "Arquitectura de backend", I think that one talk a lot about to have a good performance, like lazy loading and all those stuff, that provide a good amount of information to add it in a project to prevent any lawsuit, so check, recheck, audit and lmk what u think... Obviously u need to check our project to make sure what we need and what its not need it, so try to get the context about it... Lmk what u think what should we do, pls."
- L2: "The option A sounds awesome to start. B I still pending for the answer, the C sounds very helpful for us, the D sounds good. Remember to take judgment day when its need it, before to implement remember to always check, recheck, audit and evaluate and if its need it use judgment day(u have my proval to use it). And about the "evitar demanda" folder I will improve it so u can get context and to check if its need it to add something or not. Are we clean?"
- L3: Judgment Day round 1 (jd-judge-a, jd-judge-b), 11 candidate rows: severe JD-B-001 (placeholders can ship; also JD-A-003) and JD-B-002 (unverified "acuerdos de tratamiento de datos" claim). Fixed inline by the parent, NOT through jd-fix-agent and NOT re-judged: deploy-guard test on LEGAL_ENTITY (red until the owner fills it in), DPA claim removed until slice B is done, wording trimmed to what the code does (no "anonimizan", audit log "protegido ... mediante controles de la base de datos", password "no la almacenamos", IP address disclosed), layout `connection()` spec, proxy tests assert `getUser` is not called on legal paths. Not acted on: JD-B-007 (CSP no-third-party-origins test), JD-B-008 (axe on legal pages, goes to slice D), lawyer-review notes (liability cap carve-outs).
- L4: Owner, verbatim: "1. create yours and check it. 2. So far we dont have a lawyer so try to do it and at the end u just need to make sure what the lawyer needs to check in the project. 3. Whats the slice B wants from me?" and, for the publisher name and email: "Put something to add in the future, right now just add like NAMEUSERHERE" / "We dont have nothing right now but add like ADDRESSUSER@GMAIL.COM just in case". Done: `LEGAL_ENTITY` holds those stand-ins; RNC and address are optional (null until the service is charged); the deploy-guard test treats the stand-ins as placeholders, so CI stays red until real values replace them. Liability carve-out (dolo, fraude, negligencia grave) added to the terms. Lawyer checklist: odd/tasks/legal-lawyer-review.md.
- L5: Owner chose to commit with the pre-commit review skipped (`--no-verify`), keeping the stand-ins `NAMEUSERHERE` / `ADDRESSUSER@EMAIL.COM`. Reason: the review rejects placeholder identity values, and the owner has no real name or mailbox yet. The `legal entity (deploy guard)` test stays red on purpose, so CI blocks the merge until real values replace them. Both Supabase and Vercel are on free plans (owner, 2026-11-22).
