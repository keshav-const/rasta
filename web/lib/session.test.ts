import { describe, it, expect, vi, beforeEach } from "vitest";

// requireAdmin reads the admin session cookie via next/headers — mock it so we can drive
// the cookie value from each test.
const cookieStore = { get: vi.fn() };
vi.mock("next/headers", () => ({ cookies: async () => cookieStore }));

import { createSessionToken } from "./auth";
import { requireAdmin } from "./session";

describe("requireAdmin — fail-closed authz for privileged server actions (audit P0.2)", () => {
  beforeEach(() => {
    cookieStore.get.mockReset();
    process.env.ADMIN_SESSION_SECRET = "test-secret-key";
  });

  it("throws when ADMIN_ENABLED is not 'true', even with a valid session", async () => {
    process.env.ADMIN_ENABLED = "false";
    const token = await createSessionToken();
    cookieStore.get.mockReturnValue({ value: token });
    await expect(requireAdmin()).rejects.toThrow("unauthorized");
  });

  it("throws on an enabled deployment with no session cookie", async () => {
    process.env.ADMIN_ENABLED = "true";
    cookieStore.get.mockReturnValue(undefined);
    await expect(requireAdmin()).rejects.toThrow("unauthorized");
  });

  it("throws on a tampered/invalid token", async () => {
    process.env.ADMIN_ENABLED = "true";
    cookieStore.get.mockReturnValue({ value: "garbage.token" });
    await expect(requireAdmin()).rejects.toThrow("unauthorized");
  });

  it("resolves only for an enabled deployment with a valid admin session", async () => {
    process.env.ADMIN_ENABLED = "true";
    const token = await createSessionToken();
    cookieStore.get.mockReturnValue({ value: token });
    await expect(requireAdmin()).resolves.toBeUndefined();
  });
});
