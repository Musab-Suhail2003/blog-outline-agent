/**
 * Phase 2 — Research. One call per topic, then one synthesis call.
 *
 * Google Search grounding isn't available on the Gemini free tier, so by default each topic is
 * researched from the model's market knowledge and then VERIFIED: the app visits each named
 * competitor's site and blog and pulls their real article titles. If GEMINI_SEARCH_MODEL is set
 * (paid tier), a grounded Google Search call is used instead of model knowledge.
 */
import "server-only";
import { callJson, groundedSearch, newUsage, SEARCH_MODEL, type Usage } from "../gemini";
import { extractPage, safeFetch } from "../fetchPage";
import { RESEARCH_SYSTEM, groundedTopicPrompt, structureGroundedPrompt, synthesisPrompt, topicResearchPrompt } from "../prompts/research";
import { ResearchSchema, TopicResearchSchema, type Profile, type Research, type TopicResearch } from "../schemas";
import { log, patchState, type ProjectRow, type ResearchTopicResult } from "../db";
import { rootDomain } from "../url";

// Strong signals first (a real blog index), then weaker "content hub" paths.
const BLOG_PATH_STRONG = /^\/(blogs?|journal|news|articles|stories|magazine|insights)(\/[^/]+)?\/?$/i;
const BLOG_PATH_WEAK = /^\/(guides|resources|learn|tips)\/?$/i;
const BLOG_TEXT = /\b(blog|journal|stories|magazine|articles|insights)\b/i;

function findBlogLink(links: { href: string; text: string }[]) {
  const path = (h: string) => new URL(h).pathname;
  return (
    links.find((l) => BLOG_PATH_STRONG.test(path(l.href))) ??
    links.find((l) => BLOG_TEXT.test(l.text) && path(l.href).split("/").filter(Boolean).length <= 2) ??
    links.find((l) => BLOG_PATH_WEAK.test(path(l.href)))
  );
}

type Verified = { verified: boolean; blogUrl?: string; blogTopics: string[]; homepage: string };

/** Visit a competitor's homepage and blog (if any). Best effort, ~15 s budget. */
export async function verifyCompetitor(url: string): Promise<Verified> {
  let home: string;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    home = `${u.protocol}//${u.hostname}/`;
  } catch {
    return { verified: false, blogTopics: [], homepage: url };
  }
  const work = (async (): Promise<Verified> => {
    const res = await safeFetch(home, { siteUrl: home });
    if (res.status >= 400) return { verified: false, blogTopics: [], homepage: home };
    const page = extractPage(res.body, res.url, home);
    const blogLink = findBlogLink(page.internalLinks);
    if (!blogLink) return { verified: true, blogTopics: [], homepage: res.url };

    try {
      const blogRes = await safeFetch(blogLink.href, { siteUrl: home });
      if (blogRes.status >= 400) return { verified: true, blogTopics: [], homepage: res.url };
      const blog = extractPage(blogRes.body, blogRes.url, home);
      const blogPath = new URL(blog.url).pathname.replace(/\/$/, "");
      const titles = new Set<string>();
      // Article links: deeper than the blog index, with title-like text.
      for (const l of blog.internalLinks) {
        const p = new URL(l.href).pathname;
        const text = l.text.replace(/\s*By [A-Z][\w .'-]{1,30}$/, "").trim(); // "…DietBy Shifa Admin"
        if (p.startsWith(blogPath + "/") && text.length >= 18 && text.length <= 140 && !/read more|continue|next|previous|page \d/i.test(text)) {
          titles.add(text);
        }
      }
      for (const h of blog.headings) {
        const t = h.replace(/^H\d:\s*/, "");
        if (t.length >= 18 && t.length <= 140) titles.add(t);
      }
      return { verified: true, blogUrl: blog.url, blogTopics: [...titles].slice(0, 15), homepage: res.url };
    } catch {
      return { verified: true, blogTopics: [], homepage: res.url };
    }
  })();
  const timeout = new Promise<Verified>((r) => setTimeout(() => r({ verified: false, blogTopics: [], homepage: home }), 15_000));
  try {
    return await Promise.race([work, timeout]);
  } catch {
    return { verified: false, blogTopics: [], homepage: home };
  }
}

async function researchTopic(profile: Profile, topic: string, clientDomain: string, usage: Usage, deadline: number): Promise<ResearchTopicResult> {
  let data: TopicResearch;
  let grounded = false;
  let groundedSources: { title: string; url: string }[] = [];

  if (SEARCH_MODEL) {
    const g = await groundedSearch(groundedTopicPrompt(profile, topic), usage, deadline);
    groundedSources = g.sources;
    grounded = true;
    ({ data } = await callJson({ schema: TopicResearchSchema, system: RESEARCH_SYSTEM, prompt: structureGroundedPrompt(profile, topic, g.text), usage, deadline, tier: "fast" }));
  } else {
    ({ data } = await callJson({ schema: TopicResearchSchema, system: RESEARCH_SYSTEM, prompt: topicResearchPrompt(profile, topic), usage, deadline, tier: "fast" }));
  }

  // Verify competitors by visiting their sites (skip the client's own domain).
  const comps = data.competitors
    .filter((c) => {
      try {
        return rootDomain(new URL(/^https?:/i.test(c.url) ? c.url : `https://${c.url}`).hostname) !== clientDomain;
      } catch {
        return false;
      }
    })
    .slice(0, 4);
  const checks = await Promise.all(comps.map((c) => verifyCompetitor(c.url)));
  const competitors = comps.map((c, i) => ({
    name: c.name,
    url: checks[i].homepage,
    verified: checks[i].verified,
    blogTopics: checks[i].blogTopics,
    whatTheyPublish: c.whatTheyPublish,
    blogUrl: checks[i].blogUrl,
  }));

  const sources = [
    ...groundedSources,
    ...competitors.filter((c) => c.verified).map((c) => ({ title: c.name, url: c.url })),
    ...competitors.filter((c) => c.blogUrl).map((c) => ({ title: `${c.name} blog`, url: c.blogUrl! })),
  ];

  return {
    topic,
    query: data.searchQuery || topic,
    summary: data.rankingContent.join("; "),
    competitors: competitors.map((c) => ({ name: c.name, url: c.url, verified: c.verified, blogTopics: c.blogTopics, whatTheyPublish: c.whatTheyPublish })),
    commonQuestions: data.commonQuestions,
    contentGaps: data.contentGaps,
    keywordIdeas: data.keywordIdeas,
    rankingContent: data.rankingContent,
    sources,
    grounded,
  };
}

export async function researchStep(project: ProjectRow, deadline: number): Promise<{ done: boolean }> {
  if (project.research) return { done: true };
  const profile = project.profile;
  if (!profile) throw new Error("Explore phase hasn't finished yet");

  const topics = profile.topicsToResearch.slice(0, 3);
  const doneTopics = project.state.research?.topics ?? [];

  if (doneTopics.length === 0) {
    await log(
      project.id,
      "research",
      SEARCH_MODEL
        ? `Researching ${topics.length} topics with Google Search: ${topics.map((t) => `"${t}"`).join(", ")}`
        : `Researching ${topics.length} topics: ${topics.map((t) => `"${t}"`).join(", ")}. The free Gemini tier has no Google Search, so I'll use AI market knowledge and verify competitors by visiting their sites and blogs`,
    );
  }

  if (doneTopics.length < topics.length) {
    const topic = topics[doneTopics.length];
    const usage = newUsage();
    const r = await researchTopic(profile, topic, project.domain, usage, deadline);
    const reachable = r.competitors.filter((c) => c.verified);
    const withBlogs = r.competitors.filter((c) => c.blogTopics.length);
    const example = withBlogs[0]?.blogTopics[0];
    const parts = [
      `${r.grounded ? "Searched" : "Researched"} "${r.query}" → checked ${r.competitors.length} competitor sites (${reachable.length} reachable${withBlogs.length ? `, ${withBlogs.length} with blogs` : ""})`,
      withBlogs.length ? `${withBlogs.map((c) => c.name).join(", ")} publish posts like "${example}"` : "",
      r.contentGaps[0] ? `gap: ${r.contentGaps[0]}` : "",
    ].filter(Boolean);
    await log(project.id, "research", parts.join("; "), { usage, detail: { topic: r.topic, sources: r.sources } });
    await patchState(project, { research: { topics: [...doneTopics, r] } }, { error: null });
    return { done: false };
  }

  // Synthesis
  const usage = newUsage();
  const { data } = await callJson({
    schema: ResearchSchema,
    system: RESEARCH_SYSTEM,
    prompt: synthesisPrompt(profile, doneTopics),
    usage,
    deadline,
    tier: "fast",
  });
  const research = finalizeResearch(data, doneTopics);
  await patchState(project, {}, { research, status: "planning", error: null });
  await log(
    project.id,
    "research",
    `Research summary: ${research.competitors.length} competitors, ${research.commonQuestions.length} common questions, ${research.contentGaps.length} content gaps${research.contentGaps[0] ? ` (e.g. ${research.contentGaps[0]})` : ""}`,
    { usage },
  );
  return { done: true };
}

/** Replace model-supplied sources with the real URLs we visited; prefer verified competitor URLs. */
export function finalizeResearch(data: Research, topics: ResearchTopicResult[]): Research {
  const seen = new Set<string>();
  const sources: Research["sources"] = [];
  for (const t of topics)
    for (const s of t.sources) {
      if (!s.url || seen.has(s.url)) continue;
      seen.add(s.url);
      sources.push(s);
    }
  const verifiedByName = new Map<string, string>();
  for (const t of topics) for (const c of t.competitors) if (c.verified) verifiedByName.set(c.name.toLowerCase(), c.url);
  const competitors = data.competitors.map((c) => ({ name: c.name, url: verifiedByName.get(c.name.toLowerCase()) ?? c.url }));
  return { ...data, competitors, sources: sources.slice(0, 30) };
}
