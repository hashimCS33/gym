// `__Host-` prefix: browsers only accept it with Secure, Path=/ and no Domain, which pins the
// cookie to this exact host. Secure is therefore set in every environment; Chrome and Firefox
// accept Secure cookies on http://localhost (Safari: use `next dev --experimental-https`).
export const SESSION_COOKIE = "__Host-session";

/** Absolute session lifetime (seconds). The Redis record has a shorter sliding idle TTL. */
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
export const SESSION_IDLE_TTL = 60 * 60 * 24 * 7;

export const sessionCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "lax",
  path: "/",
} as const;

/** Trusted-device marker for login rate limiting (see `device.ts`). Never authenticates anything by itself. */
export const DEVICE_COOKIE = "__Host-device";
export const DEVICE_TTL_SECONDS = 60 * 60 * 24 * 90;

export const deviceCookieOptions = {
  httpOnly: true,
  secure: true,
  sameSite: "strict",
  path: "/",
  maxAge: DEVICE_TTL_SECONDS,
} as const;
