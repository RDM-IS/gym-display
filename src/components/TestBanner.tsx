import { isTestHost } from "../lib/test-copy";

/** TEST-ENV: always on screen in the test app, never in the real one. */
export default function TestBanner({ hostname = window.location.hostname }: { hostname?: string }) {
  if (!isTestHost(hostname)) return null;
  return (
    <div className="test-banner" role="note" data-testid="test-banner">
      Test app · nothing here is saved to your real history
    </div>
  );
}
