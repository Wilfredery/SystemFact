# breach-protocol — what to do when personal data may have leaked

Written by the engineering side, not by a lawyer. The legal points (deadline, who must be told) are
OPEN and listed at the end; until the lawyer answers, this protocol uses the strictest safe
default: tell the affected companies quickly, in writing.

Scope: any confirmed or suspected event where personal data of a company's clients or of SystemFact
users was read, changed, lost or disclosed by someone who should not have had access.
Examples: a cross-tenant query returning another company's rows, a leaked secret, a lost laptop with
a session, a misconfigured RLS policy, a database or Vercel account takeover.

## Roles

- **Decision owner:** the SystemFact owner. Decides severity, containment steps and notifications.
  Backup decision owner: _to be named by the owner_.
- **Engineering:** whoever is working on the code (human or agent) investigates and contains. An
  agent never notifies anyone outside the team on its own; it prepares the draft and the owner sends.

## Steps (in order)

1. **Detect and write it down.** Open `odd/incidents/<yyyy-mm-dd>-<short-name>.md` the moment a
   suspicion exists. Record the UTC time you learned of it, who reported it and what was seen. Do not
   paste personal data or secrets into it.
2. **Contain first.** Pick what applies, smallest step that stops the leak:
   - Rotate the exposed secret (Supabase keys, `DATABASE_URL`, Vercel env vars) and redeploy.
   - Deactivate the affected user (`activo=false`) or the company (`Empresa.activa=false`).
   - Roll back or disable the faulty code path (Vercel: promote the previous deployment).
   - Revoke the session or token involved. Never delete rows to "clean up": evidence stays.
3. **Assess.** Answer in the incident file:
   - Which companies (`empresaId`) and which data (clients, users, fiscal documents, login attempts
     with IP) were exposed? Was it read, changed or lost?
   - From when to when? Use the append-only audit log, the login-attempt table, the Supabase and
     Vercel logs. The audit log holds field names only, never values (since slice C).
   - Is it still happening? Is it contained?
4. **Decide severity.** High = personal data of another company or any credential was exposed, or we
   cannot rule it out. Low = no personal data left our control (for example a secret rotated before
   any use). High goes to step 5; Low is recorded and closed with the reason.
5. **Notify the affected companies without undue delay.** Written, from the owner, in Spanish.
   Say: what happened, what data, when, what we did, what they should do (for example warn their
   clients, reset passwords), and a contact. Do not speculate and do not minimize. If the
   assessment is incomplete, send what is known now and update later.
6. **Authority and data subjects.** Whether the Dominican authority must be told, and by when, is
   an open legal point (below). Until answered, the owner decides with the lawyer on a case by case
   basis, and the incident file records that decision and its reason.
7. **Fix the cause and prove it.** A regression test that fails before the fix and passes after;
   for tenant leaks also an RLS or integration test. Follow the normal PR flow (CI, review).
8. **Review.** Within one week: what let it happen, what detects it sooner, update this protocol and
   the checks. Close the incident file with the dates of each step above.

## Data we can use as evidence

- Append-only audit log (who, what entity, which fields, when). Never edit it.
- Login-attempt rows (typed username and IP; retention is an open point).
- Terms-acceptance rows (append-only): shows who accepted which version and when.
- Supabase project logs and Vercel deployment and runtime logs (free plans keep little history:
  export what is needed immediately).

## Open legal points (for the lawyer)

See `odd/tasks/legal-lawyer-review.md`:

- Item 8: is there a Dominican duty to notify the authority or the data subjects, and what is the
  deadline? (The 72 hours often quoted is a GDPR figure, not confirmed for Ley 172-13.)
- Item 1: processor versus controller roles decide who must notify whom.
- Item 5: retention of logs and audit rows, which limits what evidence still exists.
