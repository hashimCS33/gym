// In-memory stand-in for the incoming request's cookies (what `cookies()` from next/headers reads).
const jar = new Map<string, string>();

export const requestCookies = {
  set: (name: string, value: string) => void jar.set(name, value),
  clear: () => jar.clear(),
};

export function cookieStore() {
  return {
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  };
}
