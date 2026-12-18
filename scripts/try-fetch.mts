// Manual check of the safe fetcher against real sites: npx tsx --conditions=react-server scripts/try-fetch.mts <url>...
import { fetchPage, discoverSitemapUrls } from "../lib/fetchPage";
import { verifyCompetitor } from "../lib/agent/research";
for (const site of process.argv.slice(2)) {
  const t0 = Date.now();
  try {
    const [p, sm] = await Promise.all([fetchPage(site, site), discoverSitemapUrls(site)]);
    console.log(`\n== ${site} (${Date.now() - t0}ms) title="${p.title}" text=${p.mainText.length} links=${p.internalLinks.length} sitemap=${sm.length}`);
    console.log("  headings:", p.headings.slice(0, 5).join(" | "));
    console.log("  links:", p.internalLinks.slice(0, 8).map((l) => `${l.text}→${new URL(l.href).pathname}`).join(", "));
    console.log("  sitemap:", sm.slice(0, 5).join(", "));
    const v = await verifyCompetitor(site);
    console.log("  blog:", v.blogUrl, v.blogTopics.slice(0, 4));
  } catch (e) {
    console.log(`\n== ${site} FAILED (${Date.now() - t0}ms):`, (e as Error).message);
  }
}
