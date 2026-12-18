/**
 * Safe page fetcher + cheerio extraction.
 *
 * SSRF protection:
 *  - http/https only, no credentials in URLs, default ports only (80/443)
 *  - every connection's DNS lookup is checked: private, loopback and link-local
 *    addresses are refused *at connect time* (so DNS rebinding can't sneak past)
 *  - same site only (www / non-www both allowed), including across redirects
 *  - at most 3 redirects, 10 s timeout, 2 MB body cap
 */
import "server-only";
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";
import type { LookupFunction } from "node:net";
import * as cheerio from "cheerio";
import { canonicalPageUrl, isLowValuePage, isPrivateIp, isSameSite } from "./url";

export const MAX_BYTES = 2 * 1024 * 1024;
export const TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
export const MAIN_TEXT_LIMIT = 6000;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export class FetchError extends Error {
  constructor(
    message: string,
    public code: "blocked" | "unreachable" | "timeout" | "too_large" | "http" | "not_html" | "redirect",
    public status?: number,
    /** For a refused off-site redirect: where the site tried to send us. */
    public target?: string,
  ) {
    super(message);
  }
}

export type PageLink = { text: string; href: string };
export type FetchedPage = {
  url: string;
  title: string;
  metaDescription: string;
  headings: string[];
  mainText: string;
  internalLinks: PageLink[];
};

/** DNS lookup that refuses non-public addresses. Used for every socket we open. */
export const safeLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = (addresses as unknown as dns.LookupAddress[]) || [];
    const bad = list.find((a) => isPrivateIp(a.address));
    if (!list.length || bad) {
      const e = new Error(`Refusing to connect to a private or local address (${hostname})`) as NodeJS.ErrnoException;
      e.code = "EBLOCKED";
      return callback(e, "", 4);
    }
    if ((options as dns.LookupOptions)?.all) {
      return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    }
    callback(null, list[0].address, list[0].family);
  });
};

/** Validate a URL before any network activity. Throws FetchError("blocked"). */
export function assertFetchable(rawUrl: string, siteUrl?: string): URL {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new FetchError("Invalid URL", "blocked");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("Only http/https URLs are allowed", "blocked");
  if (u.username || u.password) throw new FetchError("URLs with credentials are not allowed", "blocked");
  if (u.port && u.port !== "80" && u.port !== "443") throw new FetchError("Non-standard ports are not allowed", "blocked");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && isPrivateIp(host)) throw new FetchError("Private or local addresses are not allowed", "blocked");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new FetchError("Local hostnames are not allowed", "blocked");
  }
  if (siteUrl && !isSameSite(u.toString(), siteUrl)) throw new FetchError("Only pages on the same website can be read", "blocked");
  return u;
}

type RawResponse = { url: string; status: number; contentType: string; body: string };

function requestOnce(u: URL, signal: AbortSignal): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      {
        method: "GET",
        lookup: safeLookup,
        signal,
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5",
          "Accept-Language": "en-US,en;q=0.9",
          "Accept-Encoding": "gzip, deflate, br",
        },
      },
      (res) => {
        const status = res.statusCode || 0;
        if (status >= 300 && status < 400) {
          res.resume();
          return resolve({ status, headers: res.headers, body: Buffer.alloc(0) });
        }
        const declared = Number(res.headers["content-length"] || 0);
        if (declared > MAX_BYTES) {
          res.destroy();
          return reject(new FetchError("Page is larger than 2 MB", "too_large"));
        }
        const enc = String(res.headers["content-encoding"] || "").toLowerCase();
        let stream: NodeJS.ReadableStream = res;
        if (enc === "gzip" || enc === "x-gzip") stream = res.pipe(zlib.createGunzip());
        else if (enc === "deflate") stream = res.pipe(zlib.createInflate());
        else if (enc === "br") stream = res.pipe(zlib.createBrotliDecompress());

        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_BYTES) {
            res.destroy();
            reject(new FetchError("Page is larger than 2 MB", "too_large"));
            return;
          }
          chunks.push(c);
        });
        stream.on("end", () => resolve({ status, headers: res.headers, body: Buffer.concat(chunks) }));
        stream.on("error", (e) => reject(e));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

/** Fetch a URL with redirect handling and all the safety rules. */
export async function safeFetch(rawUrl: string, opts: { siteUrl?: string } = {}): Promise<RawResponse> {
  let current = assertFetchable(rawUrl, opts.siteUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      let res;
      try {
        res = await requestOnce(current, controller.signal);
      } catch (e) {
        if (e instanceof FetchError) throw e;
        const err = e as NodeJS.ErrnoException;
        if (controller.signal.aborted || err.name === "AbortError") throw new FetchError("The site took longer than 10 seconds to respond", "timeout");
        if (err.code === "EBLOCKED") throw new FetchError(err.message, "blocked");
        throw new FetchError(`Could not reach the site (${err.code || err.message})`, "unreachable");
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.location;
        if (!loc) throw new FetchError(`Redirect without a location (HTTP ${res.status})`, "redirect");
        if (hop === MAX_REDIRECTS) throw new FetchError("Too many redirects", "redirect");
        // Redirects may only stay on the same site (e.g. http → https, non-www → www).
        const next = new URL(loc, current).toString();
        try {
          current = assertFetchable(next, opts.siteUrl ?? current.toString());
        } catch (e) {
          if (e instanceof FetchError) throw new FetchError(`The site redirects to another website (${new URL(next).hostname})`, "redirect", res.status, next);
          throw e;
        }
        continue;
      }
      const contentType = String(res.headers["content-type"] || "");
      return { url: current.toString(), status: res.status, contentType, body: res.body.toString("utf8") };
    }
    throw new FetchError("Too many redirects", "redirect");
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch + extract a page. Throws FetchError for blocked/unreachable/non-HTML pages. */
export async function fetchPage(url: string, siteUrl: string): Promise<FetchedPage> {
  const res = await safeFetch(url, { siteUrl });
  if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503) {
    throw new FetchError(`The site blocked our request (HTTP ${res.status})`, "http", res.status);
  }
  if (res.status >= 400) throw new FetchError(`The page returned HTTP ${res.status}`, "http", res.status);
  if (res.contentType && !/html|xml|text\/plain/i.test(res.contentType)) {
    throw new FetchError(`Not a web page (${res.contentType.split(";")[0]})`, "not_html");
  }
  return extractPage(res.body, res.url, siteUrl);
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

const BLOCK_TAGS = new Set(["p", "div", "span", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "header", "footer", "figcaption", "time", "td", "th", "dt", "dd", "img"]);

type DomNode = { type: string; data?: string; name?: string; children?: DomNode[]; attribs?: Record<string, string> };

/**
 * Like cheerio's .text(), but inserts a space between child elements, so a card link like
 * <a><h3>Title</h3><p>Subtitle</p></a> reads "Title Subtitle" instead of "TitleSubtitle".
 */
export function spacedText(node: DomNode): string {
  const parts: string[] = [];
  const walk = (n: DomNode) => {
    if (n.type === "text") parts.push(n.data ?? "");
    else if (n.type === "tag" || n.type === "script" || n.type === "style") {
      if (n.name === "script" || n.name === "style") return;
      const block = BLOCK_TAGS.has(n.name ?? "");
      if (block) parts.push(" ");
      n.children?.forEach(walk);
      if (block) parts.push(" ");
    }
  };
  (node.children ?? []).forEach(walk);
  return clean(parts.join(""));
}
const UI_HEADING = /^(log ?in|sign ?in|sign ?up|register|search|cart|your cart|shopping cart|total:?|subtotal|select your (country|region|currency)|menu|main menu|newsletter|subscribe|join our (newsletter|mailing list)|account|my account|wishlist|filter|sort by|quick view|close|you may also like)$/i;

/** Pull title, meta description, headings, readable text and internal links out of HTML. */
export function extractPage(html: string, pageUrl: string, siteUrl: string): FetchedPage {
  const $ = cheerio.load(html);
  const title = clean($("title").first().text()) || clean($('meta[property="og:title"]').attr("content") || "");
  const metaDescription = clean(
    $('meta[name="description"]').attr("content") || $('meta[property="og:description"]').attr("content") || "",
  );

  // Links first (before we strip nav/footer, which often hold the best ones).
  const seen = new Set<string>();
  const internalLinks: PageLink[] = [];
  $("a[href]").each((_, el) => {
    const href = canonicalPageUrl($(el).attr("href") || "", pageUrl);
    if (!href || !isSameSite(href, siteUrl) || isLowValuePage(href)) return;
    if (seen.has(href) || href === canonicalPageUrl(pageUrl)) return;
    seen.add(href);
    const text = (spacedText(el as unknown as DomNode) || clean($(el).attr("title") || $(el).attr("aria-label") || "")).slice(0, 120);
    internalLinks.push({ text, href });
  });

  $("script, style, noscript, svg, iframe, template, form, [aria-hidden=true]").remove();
  $("header nav, footer, .cookie, #cookie, [class*=cookie-banner], [class*=newsletter]").remove();
  // Modals, drawers and popups (cart drawers, country pickers, search overlays, login forms).
  $('[role=dialog], dialog, [aria-modal=true], [class*=drawer], [id*=drawer], [class*=modal], [id*=modal], [class*=popup], [class*=predictive-search]').remove();

  const headings: string[] = [];
  $("h1, h2, h3").each((_, el) => {
    const t = spacedText(el as unknown as DomNode);
    if (!t || t.length < 4 || t.length >= 150 || UI_HEADING.test(t)) return;
    const h = `${el.tagName.toUpperCase()}: ${t}`;
    if (!headings.includes(h)) headings.push(h);
  });

  const root = $("main").length ? $("main") : $("body");
  const blocks: string[] = [];
  root.find("h1, h2, h3, h4, p, li, td, blockquote, figcaption, dd, dt, span.price, .price").each((_, el) => {
    const t = clean($(el).text());
    if (t.length >= 3) blocks.push(t);
  });
  let mainText = [...new Set(blocks)].join("\n");
  if (mainText.length < 200) mainText = clean(root.text());

  return {
    url: pageUrl,
    title,
    metaDescription,
    headings: headings.slice(0, 40),
    mainText: mainText.slice(0, MAIN_TEXT_LIMIT),
    internalLinks: internalLinks.slice(0, 150),
  };
}

/** Candidate URLs from robots.txt → sitemap(s) or /sitemap.xml. Best-effort; never throws. */
export async function discoverSitemapUrls(siteUrl: string, limit = 80): Promise<string[]> {
  const base = new URL(siteUrl);
  const sitemapUrls = new Set<string>();
  try {
    const robots = await safeFetch(new URL("/robots.txt", base).toString(), { siteUrl });
    if (robots.status < 400) {
      for (const m of robots.body.matchAll(/^\s*sitemap:\s*(\S+)/gim)) sitemapUrls.add(m[1]);
    }
  } catch {
    /* ignore */
  }
  if (!sitemapUrls.size) sitemapUrls.add(new URL("/sitemap.xml", base).toString());

  const pages = new Set<string>();
  const queue = [...sitemapUrls].slice(0, 3);
  let fetched = 0;
  while (queue.length && fetched < 5 && pages.size < limit) {
    const sm = queue.shift()!;
    fetched++;
    try {
      const res = await safeFetch(sm, { siteUrl });
      if (res.status >= 400) continue;
      const locs = [...res.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
      if (/<sitemapindex/i.test(res.body)) {
        // Prefer page/collection/blog sitemaps over product-by-product ones.
        const ranked = locs.sort((a, b) => sitemapRank(a) - sitemapRank(b));
        queue.push(...ranked.slice(0, 3));
        continue;
      }
      for (const loc of locs) {
        const c = canonicalPageUrl(loc);
        if (c && isSameSite(c, siteUrl) && !isLowValuePage(c)) pages.add(c);
        if (pages.size >= limit) break;
      }
    } catch {
      /* ignore broken sitemaps */
    }
  }
  return [...pages];
}

function sitemapRank(u: string): number {
  if (/page/i.test(u)) return 0;
  if (/collection|categor/i.test(u)) return 1;
  if (/blog|post|article/i.test(u)) return 2;
  if (/product/i.test(u)) return 3;
  return 2;
}
