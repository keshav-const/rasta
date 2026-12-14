import { describe, it, expect } from "vitest";
import { PLANS, PRO_PRICE_LABEL, CONTACT_EMAIL, ONE_TIME_DAYS } from "./plans";

describe("PLANS catalog", () => {
  it("has exactly free / pro / enterprise", () => {
    expect(Object.keys(PLANS).sort()).toEqual(["enterprise", "free", "pro"]);
  });

  it("limits increase free < pro < enterprise", () => {
    const { free, pro, enterprise } = PLANS;
    expect(free.reqPerMin).toBeLessThan(pro.reqPerMin);
    expect(pro.reqPerMin).toBeLessThan(enterprise.reqPerMin);
    expect(free.reqPerDay).toBeLessThan(pro.reqPerDay);
    expect(pro.reqPerDay).toBeLessThan(enterprise.reqPerDay);
  });

  it("only paid tiers get full evidence", () => {
    expect(PLANS.free.fullEvidence).toBe(false);
    expect(PLANS.pro.fullEvidence).toBe(true);
    expect(PLANS.enterprise.fullEvidence).toBe(true);
  });

  it("enterprise is sales-assisted (not self-serve)", () => {
    expect(PLANS.free.selfServe).toBe(true);
    expect(PLANS.pro.selfServe).toBe(true);
    expect(PLANS.enterprise.selfServe).toBe(false);
  });

  it("the Pro card shows the single-source price label", () => {
    expect(PLANS.pro.priceLabel).toBe(PRO_PRICE_LABEL);
  });

  it("each plan's id matches its key", () => {
    for (const [key, plan] of Object.entries(PLANS)) expect(plan.id).toBe(key);
  });
});

describe("constants", () => {
  it("contact email looks like an email", () => {
    expect(CONTACT_EMAIL).toMatch(/^[^@\s]+@[^@\s]+\.[^@\s]+$/);
  });
  it("one-time pass lasts 30 days", () => {
    expect(ONE_TIME_DAYS).toBe(30);
  });
});
