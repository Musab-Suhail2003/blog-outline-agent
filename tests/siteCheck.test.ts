import { describe, expect, it } from "vitest";
import { findClientRedirect, inspectHtml } from "@/lib/siteCheck";

describe("parked / placeholder detection", () => {
  it("flags GoDaddy-style lander redirects", () => {
    const html = `<!DOCTYPE html><html><head><script>window.onload=function(){window.location.href="/lander"}</script></head></html>`;
    expect(inspectHtml(html, "https://fakesite.com/", "fakesite.com")).toMatch(/parked/);
  });
  it("flags for-sale wording and parking hosts", () => {
    expect(inspectHtml("<h1>This domain is for sale!</h1>", "https://x.com/", "x.com")).toMatch(/for-sale/);
    expect(inspectHtml("<p>hi</p>", "https://forsale.godaddy.com/forsale/x.com", "x.com")).toMatch(/godaddy/);
  });
  it("flags default server pages", () => {
    expect(inspectHtml("<title>Welcome to nginx!</title>", "https://x.com/", "x.com")).toMatch(/placeholder/);
  });
  it("does not flag real business pages, or the registrar's own site", () => {
    expect(inspectHtml("<h1>Summer Lawn 2026</h1><p>Shop unstitched suits</p>", "https://lawn.pk/", "lawn.pk")).toBeNull();
    expect(inspectHtml("<h1>Find your domain</h1>", "https://www.godaddy.com/", "godaddy.com")).toBeNull();
  });
});

describe("findClientRedirect", () => {
  it("reads JS and meta-refresh redirects", () => {
    expect(findClientRedirect(`<script>location.href="/lander"</script>`, "https://a.com/")).toBe("https://a.com/lander");
    expect(findClientRedirect(`<script>window.location.replace('https://b.com/x')</script>`, "https://a.com/")).toBe("https://b.com/x");
    expect(findClientRedirect(`<meta http-equiv="refresh" content="0; url=/home">`, "https://a.com/")).toBe("https://a.com/home");
    expect(findClientRedirect(`<p>no redirect</p>`, "https://a.com/")).toBeNull();
  });
});
