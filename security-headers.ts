// Pure module (no `server-only`): imported by next.config.ts, which runs outside the app bundle.

export type Header = { key: string; value: string };

/**
 * Static CSP, set in next.config `headers()`. A nonce-based policy is not an option: nonces need dynamic
 * rendering on every request, and this app uses Cache Components / Partial Prerendering, whose static
 * shells cannot carry a per-request nonce. So `script-src` keeps `'unsafe-inline'` for Next's inline
 * bootstrap/RSC scripts. Everything else is locked to this origin, which still blocks third-party
 * script loading, framing, plugins, `<base>` hijacking and cross-origin form posts.
 */
export function contentSecurityPolicy({ dev }: { dev: boolean }): string {
  const directives: string[] = [
    "default-src 'self'",
    // React only uses eval in development (server error stack reconstruction).
    `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'", // next/font self-hosts the Google fonts
    `connect-src 'self'${dev ? " ws:" : ""}`, // dev: HMR websocket
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (!dev) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

/** Response headers for every route (pages, Route Handlers, static assets). */
export function securityHeaders({ dev }: { dev: boolean }): Header[] {
  const headers: Header[] = [
    { key: "Content-Security-Policy", value: contentSecurityPolicy({ dev }) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" }, // legacy browsers; CSP frame-ancestors is authoritative
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
  ];
  // HSTS on http://localhost would be ignored at best and sticky at worst; production is HTTPS only.
  if (!dev) headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" });
  return headers;
}
