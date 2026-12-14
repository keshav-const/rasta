import { describe, it, expect } from "vitest";
import { lastNDays, aggregateUsage, summarize, type UsageRow } from "./usage";

// A fixed "today" (UTC) so the date math is deterministic regardless of when tests run.
const TODAY = new Date("2026-12-14T09:30:00Z");

describe("lastNDays", () => {
  it("returns n UTC days, oldest → newest, ending on today", () => {
    const days = lastNDays(3, TODAY);
    expect(days).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
  });

  it("ignores the time-of-day (uses the UTC calendar date)", () => {
    const early = lastNDays(1, new Date("2026-12-14T00:00:01Z"));
    const late = lastNDays(1, new Date("2026-12-14T23:59:59Z"));
    expect(early).toEqual(["2026-12-14"]);
    expect(late).toEqual(["2026-12-14"]);
  });
});

describe("aggregateUsage", () => {
  const rows: UsageRow[] = [
    { api_key_id: "k1", day: "2026-12-14", requests: 10 }, // today
    { api_key_id: "k1", day: "2026-12-10", requests: 5 }, // within last 7
    { api_key_id: "k1", day: "2026-11-20", requests: 3 }, // within last 30, not last 7
    { api_key_id: "k2", day: "2026-12-14", requests: 7 },
  ];

  it("folds rows into today / last7 / last30 per key", () => {
    const agg = aggregateUsage(rows, TODAY);
    expect(agg.k1.today).toBe(10);
    expect(agg.k1.last7).toBe(15); // 10 (today) + 5 (Dec 10)
    expect(agg.k1.last30).toBe(18); // 10 + 5 + 3
    expect(agg.k2.today).toBe(7);
    expect(agg.k2.last30).toBe(7);
  });

  it("sums multiple rows for the same key+day", () => {
    const dup: UsageRow[] = [
      { api_key_id: "k1", day: "2026-12-14", requests: 4 },
      { api_key_id: "k1", day: "2026-12-14", requests: 6 },
    ];
    expect(aggregateUsage(dup, TODAY).k1.today).toBe(10);
  });

  it("produces a 14-bar sparkline whose last bar is today", () => {
    const agg = aggregateUsage(rows, TODAY);
    expect(agg.k1.spark).toHaveLength(14);
    expect(agg.k1.spark[agg.k1.spark.length - 1]).toBe(10); // today
    expect(agg.k1.spark.reduce((a, b) => a + b, 0)).toBe(15); // only days in the 14-day window
  });

  it("returns an empty object for no rows", () => {
    expect(aggregateUsage([], TODAY)).toEqual({});
  });
});

describe("summarize", () => {
  it("sums per-key usage across all keys", () => {
    const agg = aggregateUsage(
      [
        { api_key_id: "k1", day: "2026-12-14", requests: 10 },
        { api_key_id: "k2", day: "2026-12-14", requests: 7 },
      ],
      TODAY,
    );
    expect(summarize(agg)).toEqual({ today: 17, last7: 17, last30: 17 });
  });

  it("is zeroed for an empty account", () => {
    expect(summarize({})).toEqual({ today: 0, last7: 0, last30: 0 });
  });
});
