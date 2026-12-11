export const TIME_ZONE = "Europe/London";

const timeFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, weekday: "short", day: "numeric", month: "short" });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" });
const stampFmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export const clock = (iso: string) => timeFmt.format(new Date(iso));
export const day = (iso: string) => dayFmt.format(new Date(iso));
export const dayKey = (iso: string) => dayKeyFmt.format(new Date(iso));
export const stamp = (iso: string) => stampFmt.format(new Date(iso));

export function hours(h: number): string {
  const r = Math.round(h * 100) / 100;
  return `${r} ${r === 1 ? "hour" : "hours"}`;
}

export function shortHours(h: number | null): string {
  if (h === null) return "";
  const r = Math.round(h * 10) / 10;
  return `${r}`;
}

export type Status = "refused" | "warn" | "legal";

export function statusFor(rest: number, rule: number): Status {
  if (rest < rule) return "refused";
  if (rest < rule + 1) return "warn";
  return "legal";
}

/** The demo window: 30 days from Mon 14 Dec 2026. */
export const WINDOW_DAYS: string[] = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 11, 14 + i, 12)).toISOString());
