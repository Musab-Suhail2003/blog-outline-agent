/**
 * Detects websites that aren't a real business: parked / for-sale domains, registrar landers,
 * default server pages. Used before creating a project and on the homepage during exploration.
 */
import "server-only";
import { FetchError, safeFetch } from "./fetchPage";
import { rootDomain } from "./url";

const PARKING_HOSTS = [
  "forsale.godaddy.com",
  "godaddy.com",
  "afternic.com",
  "sedo.com",
  "sedoparking.com",
  "dan.com",
  "hugedomains.com",
  "bodis.com",
  "parkingcrew.net",
  "above.com",
  "undeveloped.com",
  "domainmarket.com",
  "brandbucket.com",
  "squadhelp.com",
  "atom.com",
  "sav.com",
  "parkingpage.namecheap.com",
  "namecheap.com",
  "porkbun.com",
  "dynadot.com",
  "uniregistry.com",
  "epik.com",
  "parklogic.com",
  "domainnamesales.com",
];

const PARKED_TEXT = [
  /this domain (name )?(is|may be) for sale/i,
  /buy this domain/i,
  /domain (is )?(parked|for sale)/i,
  /parked (free|domain)/i,
  /(the )?domain owner (may be|is) (willing|interested)/i,
  /make an offer on this domain/i,
  /this (web)?page is parked/i,
  /get this domain/i,
];

const PLACEHOLDER_TEXT = [
  /welcome to nginx!/i,
  /apache2? (ubuntu|debian)? ?default page/i,
  /^\s*it works!\s*$/im,
  /<title>\s*index of \//i,
  /default web site page/i,
  /domain default page/i,
  /this site is under construction and coming soon/i,
  /future home of something quite cool/i,
];

function hostMatches(host: string, list: string[]): string | null {
  const h = host.toLowerCase();
  return list.find((p) => h === p || h.endsWith(`.${p}`)) ?? null;
}

/** Find a JavaScript or meta-refresh redirect target in a tiny page. */
export function findClientRedirect(html: string, base: string): string | null {
  const js = html.match(/(?:window\.|document\.|top\.)?location(?:\.href)?\s*=\s*["']([^"']+)["']/i) ?? html.match(/location\.(?:replace|assign)\(\s*["']([^"']+)["']\s*\)/i);
  const meta = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]+content=["'][^"']*url=([^"'>\s]+)/i);
  const target = js?.[1] ?? meta?.[1];
  if (!target) return null;
  try {
    return new URL(target, base).toString();
  } catch {
    return null;
  }
}

export type SiteVerdict = { ok: true; finalUrl: string } | { ok: false; reason: string };

/** Heuristics on one HTML response. Returns a reason if the page is clearly not a business site. */
export function inspectHtml(html: string, url: string, domain: string): string | null {
  const host = new URL(url).hostname;
  const parking = hostMatches(host, PARKING_HOSTS);
  if (parking && rootDomain(host) !== domain) return `${domain} redirects to ${parking}, so it looks like a parked or for-sale domain rather than a business website.`;
  if (PARKED_TEXT.some((r) => r.test(html))) return `${domain} looks like a parked or for-sale domain page, not a business website.`;
  if (PLACEHOLDER_TEXT.some((r) => r.test(html))) return `${domain} only shows a default server or placeholder page, so there's no business content to read yet.`;
  if (/location(\.href)?\s*=\s*["']\/lander["']/i.test(html)) return `${domain} redirects to a registrar "lander" page, so it looks like a parked domain rather than a business website.`;
  return null;
}

/**
 * Fetch the homepage and decide whether it's worth exploring. Follows one same-site client-side
 * redirect (e.g. `location.href="/lander"`) to see where it really goes.
 */
export async function checkSite(url: string, domain: string): Promise<SiteVerdict> {
  let res;
  try {
    res = await safeFetch(url);
  } catch (e) {
    const msg = (e as Error).message;
    if (/ENOTFOUND|EAI_AGAIN/.test(msg)) return { ok: false, reason: `${domain} doesn't seem to exist (no DNS record). Check the spelling.` };
    return { ok: false, reason: offSiteReason(e, domain) ?? `Couldn't reach ${domain}: ${msg}` };
  }
  if (res.status >= 500) return { ok: false, reason: `${domain} returned a server error (HTTP ${res.status}). Try again later.` };

  const first = inspectHtml(res.body, res.url, domain);
  if (first) return { ok: false, reason: first };

  // Tiny page with a client-side redirect: see where it leads.
  const text = res.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/gi, " ").replace(/\s+/g, " ").trim();
  const redirect = text.length < 200 ? findClientRedirect(res.body, res.url) : null;
  if (redirect) {
    if (rootDomain(new URL(redirect).hostname) !== domain) {
      const parking = hostMatches(new URL(redirect).hostname, PARKING_HOSTS);
      return {
        ok: false,
        reason: parking
          ? `${domain} redirects to ${parking}, so it looks like a parked or for-sale domain rather than a business website.`
          : `${domain} immediately sends visitors to ${new URL(redirect).hostname}. Try entering that address instead.`,
      };
    }
    try {
      const next = await safeFetch(redirect, { siteUrl: res.url });
      const second = inspectHtml(next.body, next.url, domain);
      if (second) return { ok: false, reason: second };
    } catch (e) {
      const off = offSiteReason(e, domain);
      if (off) return { ok: false, reason: off };
    }
  }

  const u = new URL(res.url);
  return { ok: true, finalUrl: `${u.protocol}//${u.host}/` };
}

/** A blocked off-site redirect tells us where the site really goes. */
function offSiteReason(e: unknown, domain: string): string | null {
  if (!(e instanceof FetchError) || !e.target) return null;
  let host: string;
  try {
    host = new URL(e.target).hostname;
  } catch {
    return null;
  }
  if (rootDomain(host) === domain) return null;
  const parking = hostMatches(host, PARKING_HOSTS);
  return parking
    ? `${domain} redirects to ${parking}, so it looks like a parked or for-sale domain rather than a business website.`
    : `${domain} redirects to ${host}. Try entering that address instead.`;
}
