import { describe, it, expect, vi, beforeEach } from "vitest";

// A tiny chainable Supabase stub: every builder method returns `this`, and awaiting the
// builder pops the next scripted { data?, error? } off a queue — one per terminal await.
let queue: any[] = [];
let lastUpdate: any = null;
function makeAdmin() {
  const b: any = new Proxy(
    {
      then: (resolve: any, reject: any) => {
        const next = queue.length ? queue.shift() : { data: [], error: null };
        return Promise.resolve(next).then(resolve, reject);
      },
    },
    {
      get: (t: any, p) => {
        if (p in t) return t[p];
        if (p === "update") return (payload: any) => ((lastUpdate = payload), b);
        return () => b;
      },
    }
  );
  return b;
}
vi.mock("./supabase", () => ({ supabaseAdmin: () => makeAdmin() }));

import { claimWebhookEvent, syncUserEntitlement } from "./billing";

const now = () => new Date().toISOString();
const future = () => new Date(Date.now() + 86_400_000).toISOString();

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

describe("syncUserEntitlement — effective entitlement from all grants (audit P0.4)", () => {
  beforeEach(() => {
    queue = [];
    lastUpdate = null;
  });

  it("an active subscription wins with no expiry (a one-time grant can't shorten it)", async () => {
    queue = [
      { data: [{ plan: "pro", status: "active" }], error: null }, // subscriptions
      { data: [{ plan: "pro", expires_at: future() }], error: null }, // a one-time payment also exists
      { error: null }, // api_keys update
    ];
    const state = await syncUserEntitlement("user_1");
    expect(state).toEqual({ plan: "pro", expiresAt: null });
    expect(lastUpdate).toEqual({ plan: "pro", plan_expires_at: null });
  });

  it("no subscription but a valid one-time purchase -> pro until its expiry (not revoked)", async () => {
    const exp = future();
    queue = [
      { data: [], error: null }, // no active subscription (e.g. just cancelled)
      { data: [{ plan: "pro", expires_at: exp }], error: null }, // unexpired one-time payment
      { error: null },
    ];
    const state = await syncUserEntitlement("user_1");
    expect(state).toEqual({ plan: "pro", expiresAt: exp });
    expect(lastUpdate).toEqual({ plan: "pro", plan_expires_at: exp });
  });

  it("no grants -> free", async () => {
    queue = [
      { data: [], error: null },
      { data: [], error: null },
      { error: null },
    ];
    const state = await syncUserEntitlement("user_1");
    expect(state).toEqual({ plan: "free", expiresAt: null });
    expect(lastUpdate).toEqual({ plan: "free", plan_expires_at: null });
  });
});
