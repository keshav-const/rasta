import { describe, it, expect, vi, beforeEach } from "vitest";

// A tiny chainable Supabase stub: every builder method returns `this`, and awaiting the
// builder pops the next scripted { data?, error? } off a queue — one per terminal await.
let queue: any[] = [];
function makeAdmin() {
  const b: any = new Proxy(
    {
      then: (resolve: any, reject: any) => {
        const next = queue.length ? queue.shift() : { data: [], error: null };
        return Promise.resolve(next).then(resolve, reject);
      },
    },
    { get: (t: any, p) => (p in t ? t[p] : () => b) }
  );
  return b;
}
vi.mock("./supabase", () => ({ supabaseAdmin: () => makeAdmin() }));

import { claimWebhookEvent } from "./billing";

const now = () => new Date().toISOString();

describe("claimWebhookEvent — webhook processing state machine (audit P0.1)", () => {
  beforeEach(() => {
    queue = [];
  });

  it("claims a fresh delivery (no existing row)", async () => {
    queue = [
      { data: [], error: null }, // ordering lookup (processed events) -> none
      { error: null }, // insert 'processing' succeeds
    ];
    const r = await claimWebhookEvent("evt_1", "sub_1", 1000);
    expect(r).toEqual({ outcome: "claimed", isLatest: true });
  });

  it("treats an already-processed event id as a duplicate (skip)", async () => {
    queue = [
      { data: [], error: null }, // ordering
      { error: { code: "23505" } }, // insert conflict
      { data: [{ status: "processed", claimed_at: now() }], error: null }, // existing row
    ];
    const r = await claimWebhookEvent("evt_dup", "sub_1", 1000);
    expect(r).toEqual({ outcome: "duplicate" });
  });

  it("defers to an in-flight delivery (processing, not stale)", async () => {
    queue = [
      { data: [], error: null },
      { error: { code: "23505" } },
      { data: [{ status: "processing", claimed_at: now() }], error: null },
    ];
    const r = await claimWebhookEvent("evt_inflight", "sub_1", 1000);
    expect(r).toEqual({ outcome: "in_flight" });
  });

  it("re-claims a FAILED attempt so a retry re-applies (the P0.1 fix)", async () => {
    queue = [
      { data: [], error: null },
      { error: { code: "23505" } },
      { data: [{ status: "failed", claimed_at: now() }], error: null },
      { error: null }, // takeover update back to 'processing'
    ];
    const r = await claimWebhookEvent("evt_failed", "sub_1", 1000);
    expect(r).toEqual({ outcome: "claimed", isLatest: true });
  });

  it("re-claims an abandoned (stale) processing row", async () => {
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // 10 min ago
    queue = [
      { data: [], error: null },
      { error: { code: "23505" } },
      { data: [{ status: "processing", claimed_at: old }], error: null },
      { error: null }, // takeover update
    ];
    const r = await claimWebhookEvent("evt_stale", "sub_1", 1000);
    expect(r).toEqual({ outcome: "claimed", isLatest: true });
  });

  it("flags an out-of-order delivery (older than an already-applied event)", async () => {
    const newer = new Date((2000) * 1000).toISOString(); // a processed event at t=2000s
    queue = [
      { data: [{ event_at: newer }], error: null }, // ordering: a newer processed event exists
      { error: null }, // insert still claims the row
    ];
    const r = await claimWebhookEvent("evt_old", "sub_1", 1000); // this event is at t=1000s
    expect(r).toEqual({ outcome: "claimed", isLatest: false });
  });
});
