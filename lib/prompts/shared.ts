import type { Outline, Plan, Profile, Research } from "../schemas";

export const STRATEGIST =
  "You are a senior content strategist and SEO editor. You plan blog content that real customers find useful, " +
  "grounded in what the business actually sells. You never invent products, prices or facts about the business that " +
  "aren't supported by the site or research; when unsure, phrase points as things to verify or cover generally.";

export const json = (v: unknown) => JSON.stringify(v, null, 1);

export function profileBlock(p: Profile): string {
  return `BUSINESS PROFILE (from reading the website):\n${json(p)}`;
}

export function researchBlock(r: Research | null): string {
  if (!r) return "RESEARCH: none available.";
  return `RESEARCH SUMMARY (competitors, questions, gaps):\n${json({
    competitors: r.competitors,
    commonQuestions: r.commonQuestions,
    contentGaps: r.contentGaps,
    keywordIdeas: r.keywordIdeas,
  })}`;
}

export function siblingTitles(plan: Plan, exceptIndex: number): string {
  const lines: string[] = [];
  plan.categories.forEach((c, ci) =>
    c.articles.forEach((a, ai) => {
      const idx = ci * 3 + ai;
      if (idx !== exceptIndex) lines.push(`- [${c.name}] ${a.title}`);
    }),
  );
  return lines.join("\n");
}

export function sitePagesBlock(pages: { url: string; title: string }[]): string {
  if (!pages.length) return "";
  return `REAL PAGES ON THE CLIENT'S SITE (use these for internal link ideas):\n${pages
    .slice(0, 25)
    .map((p) => `- ${p.title || "(untitled)"} — ${p.url}`)
    .join("\n")}`;
}

export const OUTLINE_QUALITY_BAR = `QUALITY BAR (strict):
- 5–8 H2 sections, each with 3–5 SPECIFIC key points. A point is a concrete idea, fact to include, example, number, comparison or step.
- NEVER write filler like "Discuss the importance of X", "Explain what X is", "Talk about benefits", "Introduction to X".
  Bad: "Discuss fabric quality". Good: "Lawn thread count: 80s–100s feels softer; show how to check by holding fabric to light".
- Use real details from the business profile (product names, materials, services, locations, prices if known) and from the research.
- Answer the common questions found in research, in sections or the FAQ.
- Use H3 subsections only where they genuinely help (e.g. comparing options, step groups).
- Write in the business's tone. Useful to the reader first, promotional second: the CTA should feel like a natural next step.
- Match the market (currency, cities, seasons, local terms) when the business is local.
- Write in the site's main language.`;

export function outlineForPrompt(o: Outline): string {
  return json(o);
}
