import { describe, expect, it } from "vitest";
import { canonicalPageUrl, isLowValuePage, isPrivateIp, isSameSite, normalizeUrl } from "@/lib/url";

describe("normalizeUrl", () => {
  it("adds https and reduces to the site root", () => {
    expect(normalizeUrl("Example.com/shop?x=1")).toEqual({ url: "https://example.com/", domain: "example.com" });
  });
  it("treats www and non-www as the same project", () => {
    expect(normalizeUrl("https://www.shop.pk/collections/lawn").domain).toBe("shop.pk");
    expect(normalizeUrl("shop.pk").domain).toBe("shop.pk");
  });
  it("keeps http when given", () => {
    expect(normalizeUrl("http://foo.com").url).toBe("http://foo.com/");
  });
  it.each(["", "   ", "ftp://foo.com", "javascript:alert(1)", "localhost", "http://intranet", "https://user:pw@foo.com", "printer.local"])(
    "rejects %j",
    (input) => {
      expect(() => normalizeUrl(input)).toThrow();
    },
  );
});

describe("isPrivateIp (SSRF guard)", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "::1", "::", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "not-an-ip"])(
    "blocks %s",
    (ip) => expect(isPrivateIp(ip)).toBe(true),
  );
  it.each(["8.8.8.8", "1.1.1.1", "172.32.0.1", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows %s", (ip) =>
    expect(isPrivateIp(ip)).toBe(false),
  );
});

describe("page helpers", () => {
  it("same-site ignores www", () => {
    expect(isSameSite("https://www.a.com/x", "https://a.com/")).toBe(true);
    expect(isSameSite("https://evil.com/a.com", "https://a.com/")).toBe(false);
    expect(isSameSite("https://a.com.evil.com/", "https://a.com/")).toBe(false);
  });
  it("canonicalizes and strips tracking params", () => {
    expect(canonicalPageUrl("/about/?utm_source=x#team", "https://a.com/")).toBe("https://a.com/about");
    expect(canonicalPageUrl("mailto:x@a.com", "https://a.com/")).toBeNull();
  });
  it("skips low-value pages", () => {
    for (const u of ["https://a.com/cart", "https://a.com/account/login", "https://a.com/policies/refund-policy", "https://a.com/img/x.jpg", "https://a.com/menu.pdf"]) {
      expect(isLowValuePage(u)).toBe(true);
    }
    for (const u of ["https://a.com/pages/about-us", "https://a.com/collections/lawn", "https://a.com/services"]) {
      expect(isLowValuePage(u)).toBe(false);
    }
  });
});
