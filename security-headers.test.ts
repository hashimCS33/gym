import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { describe, expect, it } from "vitest";
import nextConfig from "./next.config";
import { contentSecurityPolicy, securityHeaders } from "./security-headers";

const asMap = (headers: { key: string; value: string }[]) => new Map(headers.map((h) => [h.key.toLowerCase(), h.value]));

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp
      .split(";")
      .map((d) => d.trim().split(/\s+/))
      .filter((parts) => parts[0])
      .map(([name, ...values]) => [name, values]),
  );
}

describe("securityHeaders (production)", () => {
  const headers = asMap(securityHeaders({ dev: false }));
  const csp = directives(headers.get("content-security-policy") ?? "");

  it("sends the baseline hardening headers", () => {
    expect(headers.get("strict-transport-security")).toBe("max-age=63072000; includeSubDomains");
    expect(headers.get("x-content-type-options")).toBe("nosniff");
    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(headers.get("cross-origin-opener-policy")).toBe("same-origin");
    expect(headers.get("permissions-policy")).toContain("camera=()");
  });

  it("CSP: same-origin only, no framing, no plugins, no base/form hijacking, no eval", () => {
    expect(csp.get("default-src")).toEqual(["'self'"]);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
    expect(csp.get("object-src")).toEqual(["'none'"]);
    expect(csp.get("base-uri")).toEqual(["'self'"]);
    expect(csp.get("form-action")).toEqual(["'self'"]);
    expect(csp.get("connect-src")).toEqual(["'self'"]);
    expect(csp.has("upgrade-insecure-requests")).toBe(true);
    expect(csp.get("script-src")).not.toContain("'unsafe-eval'");
    // No wildcard or third-party sources anywhere.
    for (const values of csp.values()) for (const v of values) expect(v).not.toMatch(/^\*|^https?:/);
  });
});

describe("securityHeaders (development)", () => {
  const headers = asMap(securityHeaders({ dev: true }));
  const csp = directives(contentSecurityPolicy({ dev: true }));

  it("allows eval (React dev tooling) and HMR websockets, skips HSTS and HTTPS upgrades on localhost", () => {
    expect(csp.get("script-src")).toContain("'unsafe-eval'");
    expect(csp.get("connect-src")).toContain("ws:");
    expect(csp.has("upgrade-insecure-requests")).toBe(false);
    expect(headers.has("strict-transport-security")).toBe(false);
    expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  });
});

describe("next.config (regression: headers were missing)", () => {
  it.each([PHASE_PRODUCTION_SERVER, PHASE_PRODUCTION_BUILD])("applies the headers to every path in %s", async (phase) => {
    const config = nextConfig(phase);
    expect(config.poweredByHeader).toBe(false);
    const rules = (await config.headers?.()) ?? [];
    expect(rules).toEqual([{ source: "/:path*", headers: securityHeaders({ dev: false }) }]);
  });

  it("uses the development policy only for `next dev`", async () => {
    const rules = (await nextConfig(PHASE_DEVELOPMENT_SERVER).headers?.()) ?? [];
    expect(rules[0].headers).toEqual(securityHeaders({ dev: true }));
  });
});
