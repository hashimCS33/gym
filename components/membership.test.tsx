import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MembershipCard, MembershipPill } from "./membership";

const now = new Date("2030-01-10T12:00:00Z");
const paused = {
  plan: "Monthly",
  status: "paused" as const,
  startsAt: new Date("2030-01-01T00:00:00Z"),
  endsAt: new Date("2030-02-15T00:00:00Z"),
  resumeOn: new Date("2030-01-20T00:00:00Z"),
};

describe("membership status for members", () => {
  it("a paused membership says until when, not 'no active membership'", () => {
    render(<MembershipCard membership={paused} now={now} />);
    expect(screen.getByRole("heading").textContent).toBe("Membership paused");
    expect(screen.getByText(/Paused until Sun, Jan 20/)).toBeTruthy();
  });

  it("the header pill shows the pause too", () => {
    render(<MembershipPill membership={paused} now={now} />);
    expect(screen.getByText("Paused until Jan 20")).toBeTruthy();
  });
});
