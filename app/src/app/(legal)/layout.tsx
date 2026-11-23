import Link from "next/link";
import { connection } from "next/server";

/**
 * Layout of the public legal pages (privacy notice, terms). `connection()` opts the pages into
 * per-request rendering: Next can only stamp the CSP nonce on its inline scripts while it renders
 * a request, and a prerendered page has none (odd/tasks/csp-nonce.md trap 4, same fix as /login
 * and the 404). F0 tokens only, same surface as /login.
 */
export default async function LegalLayout({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  await connection();
  return (
    <main className="flex min-h-full flex-1 flex-col items-center bg-surface-muted px-4 py-12">
      <div className="w-full max-w-3xl">
        <Link
          href="/"
          className="mb-6 inline-flex min-h-11 items-center text-sm font-medium text-link underline"
        >
          Volver a SystemFact
        </Link>
        {children}
      </div>
    </main>
  );
}
