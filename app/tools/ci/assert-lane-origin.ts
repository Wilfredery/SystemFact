/**
 * Origin guard for the production lanes (S3, odd/tasks/ci-gate-hardening.md).
 *
 * `playwright.prod.config.ts` and `playwright.prod-demo.config.ts` log in to the deployed app with
 * a real credential. Their base URL comes from an env var that a repo variable can set, so the
 * config asserts the ORIGIN here and throws otherwise: the credentials can never be sent anywhere
 * but production (or a local server for a dry run).
 *
 * The check parses with `URL` and compares the parsed origin; userinfo is rejected outright, so
 * `https://systemfact.vercel.app@evil.test` and look-alike hosts cannot slip through a string match.
 */

export const PRODUCTION_ORIGIN = "https://systemfact.vercel.app";

const LOCAL_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/**
 * Returns the normalized origin when `rawUrl` is production or a local server; throws otherwise.
 * `variableName` only labels the error. The rejected value is never echoed (it may carry userinfo).
 */
export function assertLaneOrigin(rawUrl: string, variableName: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error(`${variableName} is not a valid URL: refusing to run a production lane.`);
  }
  const hasUserinfo = url.username !== "" || url.password !== "";
  const allowed = url.origin === PRODUCTION_ORIGIN || LOCAL_ORIGIN.test(url.origin);
  if (hasUserinfo || !allowed) {
    throw new Error(
      `${variableName} must be ${PRODUCTION_ORIGIN} (or http://localhost / http://127.0.0.1 for a ` +
        "local run): refusing to send credentials to any other origin.",
    );
  }
  return url.origin;
}
