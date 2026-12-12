import { describe, expect, it } from "vitest";
import { describe as sentence, type GapRow } from "../netlify/lib/check.js";

function gap(over: Partial<GapRow>): GapRow {
  return {
    worker_id: 1,
    worker_name: "Ana",
    prev_shift_id: 1,
    next_shift_id: 2,
    prev_shift_end: "2026-12-18T15:00:00.000Z",
    next_shift_start: "2026-12-19T07:00:00.000Z",
    rest_hours: 16,
    rule_hours_used: 11,
    too_short: false,
    overlap: false,
    ...over,
  };
}

describe("rest sentences", () => {
  it("keeps the hero headline as it was", () => {
    const row = gap({ prev_shift_end: "2026-12-14T23:00:00.000Z", next_shift_start: "2026-12-15T07:00:00.000Z", rest_hours: 8, too_short: true, prev_label: "Close", next_label: "Open" });
    expect(sentence(false, row, 11)).toBe("No. Ana would close at 23:00 and open at 07:00: 8 hours' rest, rule is 11.");
  });

  it("says back to back plainly at 0 hours", () => {
    const row = gap({ prev_shift_end: "2026-12-18T15:00:00.000Z", next_shift_start: "2026-12-18T15:00:00.000Z", rest_hours: 0, too_short: true });
    expect(sentence(false, row, 11)).toBe("No. Ana would finish at Fri 15:00 and start again right away (0 hours' rest, rule is 11).");
  });

  it("shows both weekdays when the same clock time repeats a day later (24 hours)", () => {
    const row = gap({ worker_name: "Gus", prev_shift_end: "2026-12-18T23:00:00.000Z", next_shift_start: "2026-12-19T23:00:00.000Z", rest_hours: 24, prev_label: "Close" });
    expect(sentence(true, row, 11)).toBe("Allowed. Gus would close at Fri 23:00 and start at Sat 23:00: 24 hours' rest, rule is 11.");
  });

  it("shows weekdays for any gap of a day or more, and none for a short ordinary gap", () => {
    const long = gap({ prev_shift_end: "2026-12-18T15:00:00.000Z", next_shift_start: "2026-12-20T07:00:00.000Z", rest_hours: 40 });
    expect(sentence(true, long, 11)).toBe("Allowed. Ana would finish at Fri 15:00 and start at Sun 07:00: 40 hours' rest, rule is 11.");
    const short = gap({ prev_shift_end: "2026-12-18T15:00:00.000Z", next_shift_start: "2026-12-19T07:00:00.000Z", rest_hours: 16 });
    expect(sentence(true, short, 11)).toBe("Allowed. Ana would finish at 15:00 and start at 07:00: 16 hours' rest, rule is 11.");
  });

  it("keeps the overlap wording", () => {
    const row = gap({ prev_shift_end: "2026-12-18T15:00:00.000Z", next_shift_start: "2026-12-18T11:00:00.000Z", rest_hours: -4, overlap: true, too_short: true });
    expect(sentence(false, row, 11)).toBe("No. Ana would be on two shifts at once: one runs to 15:00, the next starts at 11:00, 4 hours of overlap.");
  });
});
