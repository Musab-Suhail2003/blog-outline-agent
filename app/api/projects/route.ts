import type { NextRequest } from "next/server";
import { clientIp, handle, json } from "@/lib/api";
import { createOrGetProject, getProjectByDomain, listProjects, log, rateLimit } from "@/lib/db";
import { safeFetch } from "@/lib/fetchPage";
import { normalizeUrl } from "@/lib/url";

export const maxDuration = 60;

/** GET /api/projects?url=... → look up a project by website; without url → recent projects. */
export async function GET(req: NextRequest) {
  return handle(async () => {
    const url = req.nextUrl.searchParams.get("url");
    if (url) {
      let domain: string;
      try {
        ({ domain } = normalizeUrl(url));
      } catch (e) {
        return json({ error: (e as Error).message }, 400);
      }
      const p = await getProjectByDomain(domain);
      return json({ project: p ? { id: p.id, url: p.url, domain: p.domain, status: p.status } : null });
    }
    return json({ projects: await listProjects(15) });
  });
}

/** POST /api/projects { url } → create a project, or reuse the existing one for the same domain. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    const body = (await req.json().catch(() => ({}))) as { url?: string };
    let url: string, domain: string;
    try {
      ({ url, domain } = normalizeUrl(body.url ?? ""));
    } catch (e) {
      return json({ error: (e as Error).message }, 400);
    }

    const existing = await getProjectByDomain(domain);
    if (existing) return json({ project: { id: existing.id, status: existing.status }, reused: true });

    const limit = Number(process.env.RATE_LIMIT_PROJECTS_PER_HOUR || 5);
    if (!(await rateLimit(clientIp(req), "create_project", limit))) {
      return json({ error: `Limit reached: you can analyse ${limit} new websites per hour. Try again later, or reopen a recent website.` }, 429);
    }

    // Check the site is reachable before creating anything (keeps junk out of "Recent websites").
    let finalUrl = url;
    try {
      const res = await safeFetch(url);
      if (res.status >= 500) throw new Error(`the site returned HTTP ${res.status}`);
      // Follow http→https / non-www→www redirects so the agent starts from the real homepage.
      const u = new URL(res.url);
      finalUrl = `${u.protocol}//${u.host}/`;
    } catch (e) {
      return json({ error: `Couldn't reach ${domain}: ${(e as Error).message}` }, 422);
    }

    const { project, created } = await createOrGetProject(finalUrl, domain);
    if (created) await log(project.id, "start", `New website: ${finalUrl}`);
    return json({ project: { id: project.id, status: project.status }, reused: !created });
  });
}
