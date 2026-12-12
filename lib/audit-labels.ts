// Plain-language lines for audit events (staff history and the admin audit log). Pure, client-safe.
import { plural } from "./ops-messages";

type Meta = Record<string, unknown>;

const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const released = (m: Meta) => (num(m.releasedBookings) ? `, ${plural(num(m.releasedBookings), "booking")} released` : "");
const day = (v: unknown) => {
  const s = str(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${s}T12:00:00Z`));
};
const ROLE: Meta = { member: "member", coach: "coach", staff: "front-desk" };

export function describeAuditEvent(action: string, metadata: unknown): string {
  const m: Meta = metadata && typeof metadata === "object" ? (metadata as Meta) : {};
  switch (action) {
    case "account.created":
      return `Created a ${str(ROLE[str(m.role)]) || "member"} account`;
    case "member.updated":
      return `Updated ${Array.isArray(m.fields) ? m.fields.join(", ") : "details"}`;
    case "password.reissued":
      return "Issued a temporary password";
    case "member.deactivated":
      return `Deactivated the account${released(m)}`;
    case "member.reactivated":
      return "Reactivated the account";
    case "membership.sold":
      return `Sold ${str(m.planCode)}, ${day(m.startsOn)} to ${day(m.endsOn)}`;
    case "membership.renewed":
      return `Renewed with ${str(m.planCode)}, now ends ${day(m.endsOn)}`;
    case "membership.paused":
      return `Paused until ${day(m.resumeOn)}${released(m)}`;
    case "membership.resumed":
      return `${m.automatic ? "Resumed automatically" : "Resumed"}, now ends ${day(m.endsOn)}`;
    case "membership.cancelled":
      return `Cancelled the membership${released(m)}`;
    case "plan.created":
      return `Created plan ${str(m.planCode)}`;
    case "plan.updated":
      return `Edited plan ${str(m.planCode)}`;
    case "plan.archived":
      return `Archived plan ${str(m.planCode)}`;
    case "plan.restored":
      return `Put plan ${str(m.planCode)} back on sale`;
    case "class.updated":
      return `Edited class ${Array.isArray(m.fields) ? m.fields.join(", ") : ""}`.trim();
    case "class.cancelled":
      return `Cancelled class${released(m)}${str(m.reason) ? `: “${str(m.reason)}”` : ""}`;
    case "class.series_created":
      return `Scheduled a weekly series of ${num(m.occurrences)} classes`;
    case "checkin.succeeded":
      return m.repeated ? "Checked in again" : "Checked in";
    case "checkin.denied":
      return `Check-in refused (${str(m.reason).replace("_", " ")})`;
    case "attendance.marked":
      return m.attendance === "attended" ? "Marked attended" : "Marked no-show";
    default:
      return action;
  }
}
