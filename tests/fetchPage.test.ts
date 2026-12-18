import { describe, expect, it } from "vitest";
import { assertFetchable, extractPage, safeFetch, FetchError } from "@/lib/fetchPage";

describe("assertFetchable (pre-flight SSRF checks)", () => {
  it.each([
    "file:///etc/passwd",
    "gopher://a.com/",
    "http://127.0.0.1/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://localhost/",
    "http://foo.internal/",
    "https://a.com:8443/",
    "https://user:pw@a.com/",
  ])("blocks %s", (u) => {
    expect(() => assertFetchable(u)).toThrow(FetchError);
  });
  it("blocks other sites when a site is given", () => {
    expect(() => assertFetchable("https://other.com/", "https://a.com/")).toThrow(/same website/);
    expect(() => assertFetchable("https://www.a.com/about", "https://a.com/")).not.toThrow();
  });
});

describe("safeFetch connect-time DNS check", () => {
  it("refuses hostnames that resolve to loopback", async () => {
    // localtest.me style names resolve to 127.0.0.1; "localhost." with a trailing dot bypasses the name check.
    await expect(safeFetch("http://localhost./")).rejects.toMatchObject({ code: "blocked" });
  });
});

describe("extractPage", () => {
  const html = `<html><head><title>Lawn Co | Home</title><meta name="description" content="Unstitched lawn suits"></head>
  <body><header><nav><a href="/pages/about">About</a><a href="/cart">Cart</a></nav></header>
  <main><h1>Summer Lawn 2026</h1><p>Three-piece unstitched lawn suits from PKR 4,500.</p>
  <a href="https://other.com/x">Other</a><a href="/collections/lawn?utm_source=x">Lawn</a><script>var x=1</script></main></body></html>`;
  it("pulls title, meta, headings, text and same-site links", () => {
    const p = extractPage(html, "https://lawn.pk/", "https://lawn.pk/");
    expect(p.title).toBe("Lawn Co | Home");
    expect(p.metaDescription).toBe("Unstitched lawn suits");
    expect(p.headings).toContain("H1: Summer Lawn 2026");
    expect(p.mainText).toContain("PKR 4,500");
    expect(p.mainText).not.toContain("var x");
    const hrefs = p.internalLinks.map((l) => l.href);
    expect(hrefs).toContain("https://lawn.pk/pages/about");
    expect(hrefs).toContain("https://lawn.pk/collections/lawn");
    expect(hrefs).not.toContain("https://lawn.pk/cart");
    expect(hrefs.some((h) => h.includes("other.com"))).toBe(false);
  });
});

describe("link text spacing", () => {
  it("separates nested card text instead of gluing words together", () => {
    const html = `<html><body><main><a href="/blog/quick-start"><h3>Zapier quick-start guide</h3><p>Automate with confidence</p></a></main></body></html>`;
    const p = extractPage(html, "https://z.com/blog", "https://z.com/");
    expect(p.internalLinks[0].text).toBe("Zapier quick-start guide Automate with confidence");
  });
});
