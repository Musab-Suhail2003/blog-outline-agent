// Manual check: npx tsx --conditions=react-server scripts/try-sitecheck.mts <url>...
import { checkSite } from "../lib/siteCheck";
import { normalizeUrl } from "../lib/url";
for (const input of process.argv.slice(2)) {
  const { url, domain } = normalizeUrl(input);
  const t0 = Date.now();
  const v = await checkSite(url, domain);
  console.log(`${domain.padEnd(22)} ${String(Date.now() - t0).padStart(5)}ms  ${v.ok ? `OK → ${v.finalUrl}` : `REFUSED: ${v.reason}`}`);
}
