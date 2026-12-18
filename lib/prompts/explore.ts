import type { FetchedPage } from "../fetchPage";
import type { ExploreState } from "../db";
import { json } from "./shared";

export const EXPLORE_SYSTEM =
  "You are an AI agent exploring a business website to understand it before planning its blog. " +
  "You decide which page to read next. You are efficient: you read the pages that teach you the most " +
  "(About, Products/Services/Collections, Pricing, FAQ, Locations) and skip carts, logins, policies and near-duplicates.";

export function explorePrompt(args: {
  siteUrl: string;
  state: ExploreState;
  page: FetchedPage | null;
  pageNote?: string;
  candidates: { href: string; text: string }[];
  readsLeft: number;
}): string {
  const { siteUrl, state, page, pageNote, candidates, readsLeft } = args;
  const read = state.pages.filter((p) => p.findings).map((p) => `- ${p.url} — ${p.title}: ${p.findings}`);
  return `WEBSITE: ${siteUrl}

PAGES ALREADY READ (with what they taught us):
${read.length ? read.join("\n") : "(none yet)"}

PAGE JUST READ:
${
  page
    ? json({ url: page.url, title: page.title, metaDescription: page.metaDescription, headings: page.headings, mainText: page.mainText })
    : `(could not be read) ${pageNote ?? ""}`
}

CURRENT PROFILE DRAFT:
${json(state.profileDraft ?? {})}

CANDIDATE PAGES NOT YET READ (choose only from these):
${candidates.length ? candidates.map((c) => `- ${c.href}${c.text ? ` — "${c.text}"` : ""}`).join("\n") : "(none)"}

READS LEFT: ${readsLeft}

TASK:
0. "siteIsUsable": set false ONLY if the site clearly isn't a real business/organisation website — e.g. a parked or for-sale domain,
   a registrar/hosting placeholder, a default server page, an error page, or a page with no meaningful content at all.
   Then give "unusableReason" and choose "finish". Never invent a business to fill the profile.
1. "findings": in one or two plain-English sentences, say what the page just read taught you about the business (concrete: product names, materials, services, audience, location, prices). If it taught nothing new, say so.
2. Update "profileDraft" with EVERYTHING known so far (keep earlier facts; fill every field as best you can):
   businessName, oneLiner, offerings (use the site's own product/service names), audience, market (location / where they sell),
   pricePositioning (budget / mid / premium, with example prices if seen), toneOfVoice, differentiators,
   topicsToResearch (2–3 search topics customers in this market would actually type, e.g. "unstitched lawn suits online Pakistan"),
   language (main language of the site).
3. Decide the next action:
   - "read_page" with "url" = ONE candidate URL (copied exactly) that would most improve the profile, and "reason" (short, plain English, e.g. "The About page should say who they are and where they're based").
   - "finish" when the profile is solid enough to plan a blog, or no candidate is worth reading${readsLeft <= 0 ? ". READS LEFT IS 0, SO YOU MUST FINISH." : "."}
   Prefer finishing after 3–5 informative pages rather than reading near-duplicate product pages.`;
}

export function finalizeProfilePrompt(siteUrl: string, state: ExploreState): string {
  return `WEBSITE: ${siteUrl}
Notes from the pages read:
${state.pages.map((p) => `- ${p.url} — ${p.title}: ${p.findings}`).join("\n")}

Profile draft so far:
${json(state.profileDraft ?? {})}

Return the FINAL business profile with every field filled (use "Unknown" only if truly nothing is known).
topicsToResearch must contain 2–3 realistic search topics customers in this market type into Google.`;
}
