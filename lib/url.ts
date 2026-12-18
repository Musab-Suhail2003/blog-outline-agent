/**
 * URL helpers shared by the API and the page fetcher.
 */

/** Turn user input like "Example.com/shop?x=1" into a canonical https URL + domain key. */
export function normalizeUrl(input: string): { url: string; domain: string } {
  let raw = (input || "").trim();
  if (!raw) throw new Error("Please enter a website URL.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("That doesn't look like a valid website URL.");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("Only http and https websites are supported.");
  }
  if (u.username || u.password) throw new Error("URLs with credentials are not allowed.");

  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.endsWith(".local") || host === "localhost") {
    throw new Error("Please enter a public website address (e.g. example.com).");
  }

  const domain = rootDomain(host);
  // Canonical entry point is the site root: the agent explores from the homepage.
  const url = `${u.protocol}//${host}${u.port ? `:${u.port}` : ""}/`;
  return { url, domain };
}

/** "www.shop.com" → "shop.com". Used as the project key and for same-site checks. */
export function rootDomain(host: string): string {
  return host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
}

/** Same site means same host, ignoring a leading "www.". */
export function isSameSite(a: string, b: string): boolean {
  try {
    return rootDomain(new URL(a).hostname) === rootDomain(new URL(b).hostname);
  } catch {
    return false;
  }
}

/** Strip hash and common tracking params so the same page isn't read twice. */
export function canonicalPageUrl(href: string, base?: string): string | null {
  try {
    const u = new URL(href, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    u.hash = "";
    for (const p of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|mc_)/i.test(p)) u.searchParams.delete(p);
    }
    if (u.pathname !== "/" && u.pathname.endsWith("/")) u.pathname = u.pathname.slice(0, -1);
    return u.toString();
  } catch {
    return null;
  }
}

const SKIP_EXT = /\.(jpe?g|png|gif|webp|svg|ico|bmp|tiff?|pdf|zip|rar|gz|mp4|mov|avi|mp3|wav|woff2?|ttf|eot|css|js|json|xml|txt|docx?|xlsx?|pptx?)$/i;
const SKIP_PATH =
  /(\/(cart|checkout|basket|customer_authentication|authentication|forgot-password|login|log-in|signin|sign-in|signup|sign-up|register|account|my-account|wishlist|password|admin|wp-admin|wp-login|search|feed|tag|author)(\/|$))|(privacy|terms|cookie|refund|return-policy|shipping-policy|policies\/|legal|disclaimer)/i;

/** Pages the agent shouldn't waste reads on (assets, carts, logins, legal pages). */
export function isLowValuePage(url: string): boolean {
  try {
    const u = new URL(url);
    return SKIP_EXT.test(u.pathname) || SKIP_PATH.test(u.pathname + "/");
  } catch {
    return true;
  }
}

/** Private, loopback, link-local and other non-public IP ranges (IPv4 + IPv6). */
export function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");

  // IPv4-mapped IPv6 (::ffff:10.0.0.1)
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);

  const m4 = v.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m4) {
    const [a, b] = [Number(m4[1]), Number(m4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 192 && b === 0) return true; // 192.0.0.0/24, 192.0.2.0/24
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a === 198 && b === 51) return true; // TEST-NET-2
    if (a === 203 && b === 0) return true; // TEST-NET-3
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }

  if (v.includes(":")) {
    if (v === "::" || v === "::1") return true;
    if (/^fe[89ab]/.test(v)) return true; // fe80::/10 link-local
    if (/^f[cd]/.test(v)) return true; // fc00::/7 unique local
    if (/^ff/.test(v)) return true; // multicast
    if (/^2001:db8/.test(v)) return true; // documentation
    if (/^64:ff9b:/.test(v)) return true; // NAT64 can reach IPv4 internals
    return false;
  }
  // Anything we can't parse is treated as unsafe.
  return true;
}
