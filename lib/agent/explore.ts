/**
 * Phase 1 — Explore. One call = one page read + one AI decision, so each request is short
 * and the run resumes after a reload. Up to MAX_READS pages; the model picks which.
 */
import "server-only";
import { callJson, newUsage, readUrlWithGemini } from "../gemini";
import { discoverSitemapUrls, fetchPage, FetchError, type FetchedPage } from "../fetchPage";
import { EXPLORE_SYSTEM, explorePrompt, finalizeProfilePrompt } from "../prompts/explore";
import { ExploreDecisionSchema, ProfileSchema, type Profile } from "../schemas";
import { HttpError, log, patchState, updateProject, type ExploreState, type ProjectRow } from "../db";
import { inspectHtml } from "../siteCheck";
import { canonicalPageUrl, isLowValuePage, isSameSite } from "../url";

export const MAX_READS = 6;
const THIN_PAGE_CHARS = 400;

const PRIORITY = /about|our-story|story|who-we-are|shop|store|collection|categor|product|service|solution|pricing|price|plans|menu|treatment|course|program|faq|contact|location|branch|team|feature|how-it-works|catalog/i;

function rankCandidates(cands: { href: string; text: string }[]) {
  const score = (c: { href: string; text: string }) => {
    const path = new URL(c.href).pathname;
    let s = path.split("/").filter(Boolean).length * 2; // shallow pages first
    if (PRIORITY.test(path) || PRIORITY.test(c.text)) s -= 10;
    if (/\/products?\/[^/]+$/.test(path)) s += 4; // single product pages are near-duplicates
    if (/\/blogs?\/[^/]+\/[^/]+/.test(path)) s += 6; // individual blog posts
    return s;
  };
  return [...cands].sort((a, b) => score(a) - score(b));
}

/** Short human label for a URL, e.g. `"About Us" (/pages/about)`. */
export function pageLabel(url: string, title?: string): string {
  let path = url;
  try {
    path = new URL(url).pathname || "/";
  } catch {
    /* keep raw */
  }
  if (path === "/" || path === "") return "the homepage";
  const t = (title || "").split(/\s[|–—-]\s/)[0].trim();
  return t ? `"${t.slice(0, 60)}" (${path})` : path;
}

/**
 * Stop the run for good: the site can't be analysed (parked, empty, blocked...). The project is
 * marked "error" (hidden from Recent websites); entering the domain again starts a fresh attempt.
 */
async function deadEnd(project: ProjectRow, message: string, usage?: ReturnType<typeof newUsage>): Promise<never> {
  await log(project.id, "error", message, usage ? { usage } : {});
  await updateProject(project.id, { status: "error", error: message });
  throw new HttpError(422, message);
}

const UNKNOWN = /^(unknown|n\/a|none|not specified|general products?)$/i;

export async function exploreStep(project: ProjectRow, deadline: number): Promise<{ done: boolean }> {
  const state: ExploreState = project.state.explore ?? { pages: [], candidates: [] };
  if (state.done && project.profile) return { done: true };

  const first = state.pages.length === 0;
  if (first && project.status === "new") {
    await patchState(project, {}, { status: "exploring", error: null });
    await log(project.id, "explore", `Starting: exploring ${project.domain} to understand what the business does`);
  }

  const target = first ? project.url : state.nextUrl;
  if (!target) return finalize(project, state, deadline);

  const usage = newUsage();
  let page: FetchedPage | null = null;
  let via: "fetch" | "url_context" | "failed" = "fetch";
  let pageNote = "";

  // Sitemap discovery runs alongside the homepage fetch, with its own time cap.
  const sitemapPromise = first
    ? Promise.race([discoverSitemapUrls(project.url), new Promise<string[]>((r) => setTimeout(() => r([]), 12_000))])
    : Promise.resolve<string[]>([]);

  try {
    page = await fetchPage(target, project.url);
  } catch (e) {
    pageNote = e instanceof Error ? e.message : String(e);
    if (first) {
      // Homepage failed: try Gemini's URL context before giving up.
      try {
        const text = await readUrlWithGemini(target, usage, deadline);
        page = { url: target, title: project.domain, metaDescription: "", headings: [], mainText: text, internalLinks: [] };
        via = "url_context";
        await log(project.id, "explore", `Couldn't fetch the homepage directly (${pageNote}); read it through Gemini's URL tool instead`, { usage });
      } catch {
        const friendly =
          e instanceof FetchError && e.code === "http" && (e.status === 403 || e.status === 401 || e.status === 429)
            ? `The site blocks automated visitors (${pageNote}). Try another website, or a specific page URL that is publicly accessible.`
            : `Couldn't read the website: ${pageNote}`;
        return deadEnd(project, friendly, usage);
      }
    } else {
      via = "failed";
    }
  }

  // JS-heavy page: very little text after parsing → try Gemini's URL context tool.
  if (page && via === "fetch" && page.mainText.length < THIN_PAGE_CHARS) {
    try {
      const text = await readUrlWithGemini(target, usage, deadline);
      page = { ...page, mainText: `${page.mainText}\n${text}`.trim() };
      via = "url_context";
      state.jsFallbackUsed = true;
      await log(project.id, "explore", `${pageLabel(target, page.title)} appears to need JavaScript; read it through Gemini's URL tool instead`);
    } catch {
      await log(project.id, "explore", `${pageLabel(target, page.title)} appears to need JavaScript and Gemini could not read it either; relying on the other pages and the research phase instead`);
    }
  }

  // Merge candidate links (page links + sitemap), excluding pages already read.
  const readSet = new Set([...state.pages.map((p) => p.url), canonicalPageUrl(target)].filter(Boolean) as string[]);
  const map = new Map(state.candidates.map((c) => [c.href, c]));
  for (const l of page?.internalLinks ?? []) if (!map.has(l.href)) map.set(l.href, l);
  const sitemap = await sitemapPromise;
  for (const href of sitemap) if (!map.has(href)) map.set(href, { href, text: "" });
  for (const r of readSet) map.delete(r);
  const candidates = rankCandidates([...map.values()]).slice(0, 120);
  if (first && sitemap.length) {
    await log(project.id, "explore", `Found ${sitemap.length} pages in the sitemap to choose from`);
  }

  if (first) {
    const parked = page ? inspectHtml(`<title>${page.title}</title>\n${page.mainText}`, project.url, project.domain) : null;
    if (parked) return deadEnd(project, parked, usage);
    if ((!page || page.mainText.trim().length < 40) && candidates.length === 0) {
      return deadEnd(
        project,
        `Couldn't find any readable content on ${project.domain}. The homepage is empty or only redirects with JavaScript, and there are no other pages to read. It may be a parked domain or a site that needs a full browser.`,
        usage,
      );
    }
  }

  const readsLeft = MAX_READS - (state.pages.length + 1);
  const { data: decision, model } = await callJson({
    schema: ExploreDecisionSchema,
    system: EXPLORE_SYSTEM,
    prompt: explorePrompt({
      siteUrl: project.url,
      state,
      page,
      pageNote,
      candidates: candidates.slice(0, 60),
      readsLeft,
    }),
    usage,
    deadline,
    tier: "fast",
  });

  if (first && decision.siteIsUsable === false) {
    return deadEnd(project, `Stopped: ${decision.unusableReason || `${project.domain} doesn't look like a real business website`}. Try a different website.`, usage);
  }

  const reason = first ? "start at the homepage" : state.nextReason || "looked useful";
  state.pages.push({ url: canonicalPageUrl(target) ?? target, title: page?.title || "", findings: decision.findings, via });
  state.candidates = candidates;
  state.profileDraft = { ...(state.profileDraft ?? {}), ...stripEmpty(decision.profileDraft) };

  const label = pageLabel(target, page?.title);
  const msg =
    via === "failed"
      ? `Tried to read ${label} (${reason}) but couldn't: ${pageNote}`
      : `Read ${label} — ${reason} → ${decision.findings}`;
  await log(project.id, "explore", msg, { usage, detail: { url: target, model } });

  // Next page?
  const next = decision.action === "read_page" && readsLeft > 0 ? pickNext(decision.url, candidates, readSet, project.url) : null;
  if (next) {
    state.nextUrl = next;
    state.nextReason = decision.reason;
    await patchState(project, { explore: state }, { error: null });
    return { done: false };
  }
  state.nextUrl = null;
  if (decision.action === "finish" && decision.reason) {
    await log(project.id, "explore", `Stopping exploration — ${decision.reason}`);
  }
  await patchState(project, { explore: state });
  return finalize(project, state, deadline);
}

function pickNext(url: string | undefined, candidates: { href: string }[], readSet: Set<string>, siteUrl: string): string | null {
  if (!url) return null;
  const c = canonicalPageUrl(url, siteUrl);
  if (!c || readSet.has(c) || !isSameSite(c, siteUrl) || isLowValuePage(c)) return null;
  // Prefer an exact candidate match, but accept another same-site page the model saw in the text.
  return candidates.find((x) => x.href === c)?.href ?? c;
}

function stripEmpty<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v) && !v.length) continue;
    (out as Record<string, unknown>)[k] = v;
  }
  return out;
}

async function finalize(project: ProjectRow, state: ExploreState, deadline: number): Promise<{ done: boolean }> {
  const usage = newUsage();
  let profile: Profile;
  const parsed = ProfileSchema.safeParse(state.profileDraft ?? {});
  if (parsed.success) {
    profile = parsed.data;
  } else {
    const { data } = await callJson({
      schema: ProfileSchema,
      system: EXPLORE_SYSTEM,
      prompt: finalizeProfilePrompt(project.url, state),
      usage,
      deadline,
      tier: "fast",
    });
    profile = data;
  }
  const knownOfferings = profile.offerings.filter((o) => !UNKNOWN.test(o.trim()));
  if (UNKNOWN.test(profile.businessName.trim()) || /\bunknown business\b/i.test(profile.oneLiner) || knownOfferings.length === 0) {
    return deadEnd(
      project,
      `Couldn't work out what ${project.domain} does from its pages, so I stopped rather than guess. The site may be empty, parked, or need a full browser. Try a different website.`,
      usage,
    );
  }

  state.done = true;
  await patchState(project, { explore: state }, { profile, status: "researching", error: null });
  await log(
    project.id,
    "explore",
    `Business profile ready after ${state.pages.length} page${state.pages.length === 1 ? "" : "s"}: ${profile.oneLiner}`,
    { usage, detail: { profile } },
  );
  return { done: true };
}
