// Weekly series dates. Pure. Steps are exact 7-day offsets in UTC; the gym's zone is UTC (see gym-time.ts), so
// no daylight-saving shift applies. Revisit when GYM_TIME_ZONE becomes configurable.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export function weeklyOccurrences(startsAt: Date, endsAt: Date, weeks: number): { startsAt: Date; endsAt: Date }[] {
  return Array.from({ length: weeks }, (_, i) => ({
    startsAt: new Date(startsAt.getTime() + i * WEEK_MS),
    endsAt: new Date(endsAt.getTime() + i * WEEK_MS),
  }));
}
