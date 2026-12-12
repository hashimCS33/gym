import "server-only";
import { z } from "zod";
import { redis, redisKey } from "@/server/redis";
import { DEVICE_TTL_SECONDS } from "./cookie";
import { normalizeEmail } from "./rate-limit";
import { generateSessionToken, hashToken, isWellFormedToken } from "./tokens";

/**
 * "Device cookie" (OWASP account-lockout guidance): a browser that has signed in to an account before is
 * trusted for THAT account only. A trusted device skips the per-email login cap, so an attacker burning the
 * cap cannot lock the real user out. It is not a credential: the password is still checked and the
 * per IP+email cap still applies. Only sha256(token) is stored, mapped to the account.
 */
export { DEVICE_COOKIE } from "./cookie";

const deviceKey = (deviceId: string) => redisKey("login-device", deviceId);
const userDevicesKey = (userId: string) => redisKey("login-devices", userId);

const storedDeviceSchema = z.strictObject({ userId: z.uuid(), emailHash: z.string().regex(/^[0-9a-f]{64}$/) });

const emailHash = (email: string) => hashToken(normalizeEmail(email));

async function execOrThrow(pipeline: ReturnType<typeof redis.multi>) {
  const results = await pipeline.exec();
  if (!results) throw new Error("Redis transaction aborted");
  for (const [error] of results) if (error) throw error;
}

async function readDevice(token: string | undefined) {
  if (!token || !isWellFormedToken(token)) return null;
  const raw = await redis.get(deviceKey(hashToken(token)));
  if (!raw) return null;
  try {
    return storedDeviceSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** True only for a live device token that was issued for this exact email. */
export async function isTrustedDevice(token: string | undefined, email: string): Promise<boolean> {
  const device = await readDevice(token);
  return device !== null && device.emailHash === emailHash(email);
}

/** Issues a new device token for the account and retires the one the browser presented (rotation). */
export async function issueDeviceToken(userId: string, email: string, previous?: string): Promise<string> {
  const token = generateSessionToken();
  const deviceId = hashToken(token);
  const pipeline = redis
    .multi()
    .set(deviceKey(deviceId), JSON.stringify({ userId, emailHash: emailHash(email) }), "EX", DEVICE_TTL_SECONDS)
    .sadd(userDevicesKey(userId), deviceId)
    .expire(userDevicesKey(userId), DEVICE_TTL_SECONDS);
  const old = await readDevice(previous);
  if (previous && old) {
    const previousId = hashToken(previous);
    pipeline.del(deviceKey(previousId)).srem(userDevicesKey(old.userId), previousId);
  }
  await execOrThrow(pipeline);
  return token;
}

/** Forgets every trusted device of a user (password change or reset, deactivation). */
export async function revokeAllUserDevices(userId: string): Promise<void> {
  // Only the ids read: a device issued meanwhile stays listed for the next revoke-all (see revokeAllUserSessions).
  const deviceIds = await redis.smembers(userDevicesKey(userId));
  if (deviceIds.length === 0) return;
  const pipeline = redis.multi();
  for (const id of deviceIds) pipeline.del(deviceKey(id));
  pipeline.srem(userDevicesKey(userId), ...deviceIds);
  await execOrThrow(pipeline);
}
