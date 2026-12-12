// When attendance can be marked. Pure, shared by the data layer and the coach view.
export const ATTENDANCE_OPENS_BEFORE_MS = 15 * 60 * 1000;
export const ATTENDANCE_CLOSES_AFTER_MS = 24 * 60 * 60 * 1000;

export type AttendanceWindow = "open" | "not_yet" | "closed";

export function attendanceWindow(cls: { startsAt: Date; endsAt: Date }, now: Date): AttendanceWindow {
  if (now.getTime() < cls.startsAt.getTime() - ATTENDANCE_OPENS_BEFORE_MS) return "not_yet";
  if (now.getTime() > cls.endsAt.getTime() + ATTENDANCE_CLOSES_AFTER_MS) return "closed";
  return "open";
}
