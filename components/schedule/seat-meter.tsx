// The signature element: one segment per seat. Taken seats glow orange when the class is down to its
// last seat, grey otherwise; free seats stay dark. Classes over 24 seats collapse into a continuous bar.

const SEGMENT_LIMIT = 24;

export function seatsLeft(capacity: number, booked: number): number {
  return Math.max(0, capacity - booked);
}

export function seatLabel(capacity: number, booked: number): string {
  const left = seatsLeft(capacity, booked);
  if (left === 0) return "Full";
  return `${left} of ${capacity} left`;
}

export function SeatMeter({
  capacity,
  booked,
  size = "sm",
}: {
  capacity: number;
  booked: number;
  size?: "sm" | "lg";
}) {
  const left = seatsLeft(capacity, booked);
  const taken = Math.min(booked, capacity);
  const takenColor = left === 1 ? "bg-warn" : left === 0 ? "bg-off" : "bg-muted/70";
  const height = size === "lg" ? "h-3" : "h-1.5";
  const label = `${taken} of ${capacity} seats taken`;

  if (capacity > SEGMENT_LIMIT) {
    return (
      <div role="img" aria-label={label} className={`${height} w-full overflow-hidden rounded-full bg-surface-2`}>
        <div className={`${height} ${takenColor} rounded-full`} style={{ width: `${(taken / capacity) * 100}%` }} />
      </div>
    );
  }

  return (
    <div role="img" aria-label={label} className={`flex w-full ${size === "lg" ? "gap-1.5" : "gap-1"}`}>
      {Array.from({ length: capacity }, (_, i) => (
        <span
          key={i}
          className={`${height} flex-1 rounded-full ${i < taken ? takenColor : "bg-surface-2 ring-1 ring-line-strong ring-inset"}`}
        />
      ))}
    </div>
  );
}
