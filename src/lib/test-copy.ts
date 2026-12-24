// TEST-ENV (2026-12-23): which addresses are the user-test copy. One rule, read
// by the proxy (which server a request goes to) and by the page (the banner), so
// the banner can never disagree with where the data goes.
const PREVIEW_SUFFIX = ".gym-display.pages.dev";

/** Any branch or commit preview: test.gym-display.pages.dev, 4e0c638a.… A
 * non-empty label must precede the suffix; the bare alias is not one. */
export function isTestHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host.endsWith(PREVIEW_SUFFIX) && host.length > PREVIEW_SUFFIX.length;
}
