import { createHash } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestClient, resetDatabase } from "@/test/db";

import {
  createPersonalToken,
  listPersonalTokens,
  MAX_TOKENS,
  revokeAllPersonalTokens,
  revokePersonalToken,
  TOKEN_PREFIX,
  verifyPersonalToken,
} from "./personal-tokens";

// Personal tokens (E38-5): kept as a hash, refused once expired, revoked or
// made with another password.

const db = vi.hoisted(() => ({ client: undefined as ReturnType<typeof createTestClient> | undefined }));
vi.mock("@/lib/prisma", async () => {
  const { createTestClient } = await import("@/test/db");
  db.client = createTestClient();
  return { prisma: db.client };
});
const secrets = vi.hoisted(() => ({ password: "argon2id:m=19456,t=2,p=1:c2FsdA:aGFzaA" }));
vi.mock("@/lib/env", () => ({
  env: {
    DOSSIER_SECRET: "s".repeat(40),
    get DOSSIER_PASSWORD() {
      return secrets.password;
    },
  },
}));

const prisma = () => db.client!;
const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-13T09:00:00Z");

beforeEach(async () => {
  await resetDatabase(prisma());
  secrets.password = "argon2id:m=19456,t=2,p=1:c2FsdA:aGFzaA";
});
afterAll(() => prisma().$disconnect());

describe("personal tokens (E38-5)", () => {
  it("keeps only a token's hash, with its name, access, expiry and when it was last used", async () => {
    const { token, view } = await createPersonalToken({ name: "  Morning   script ", readOnly: true, expiry: 90 }, now);
    expect(token).toMatch(new RegExp(`^${TOKEN_PREFIX}[A-Za-z0-9_-]{43}$`));
    expect(view).toEqual({ id: expect.any(String), name: "Morning script", readOnly: true, expires: "Expires 13 Mar 2027", expired: false, lastUsed: "Not used yet" });
    expect((await prisma().personalToken.findFirstOrThrow()).expiresAt).toEqual(new Date(now.getTime() + 90 * DAY));

    const row = await prisma().personalToken.findFirstOrThrow();
    expect(row.hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(JSON.stringify(row)).not.toContain(token.slice(TOKEN_PREFIX.length));

    expect((await createPersonalToken({ name: "For 30 days", readOnly: false, expiry: 30 }, now)).view.expires).toBe("Expires 12 Jan 2027");
    expect((await createPersonalToken({ name: "For 365 days", readOnly: false, expiry: 365 }, now)).view.expires).toBe("Expires 13 Dec 2027");
    expect((await createPersonalToken({ name: "Forever", readOnly: false, expiry: null }, now)).view.expires).toBe("Doesn't expire");
    expect((await listPersonalTokens(now)).map((entry) => entry.name).sort()).toEqual(["For 30 days", "For 365 days", "Forever", "Morning script"]);

    // Later on, the list says which expired and when each was last used.
    await prisma().personalToken.updateMany({ where: { name: "Morning script" }, data: { lastUsedAt: new Date("2027-03-01T10:00:00Z") } });
    const listed = await listPersonalTokens(new Date("2027-03-01T12:00:00Z"));
    expect(listed.find((entry) => entry.name === "For 30 days")).toMatchObject({ expires: "Expired 12 Jan", expired: true, lastUsed: "Not used yet" });
    expect(listed.find((entry) => entry.name === "Morning script")).toMatchObject({ expires: "Expires 13 Mar", expired: false, lastUsed: "Last used today" });
  });

  it("wants a name of its own, and no more than twenty tokens", async () => {
    await expect(createPersonalToken({ name: "  ", readOnly: false, expiry: 90 })).rejects.toThrow("Name the token first");
    await expect(createPersonalToken({ name: "x".repeat(61), readOnly: false, expiry: 90 })).rejects.toThrow("up to 60 characters");
    await createPersonalToken({ name: "Script", readOnly: false, expiry: 90 });
    await expect(createPersonalToken({ name: "Script", readOnly: true, expiry: 30 })).rejects.toThrow("There's a token by that name already");
    for (let index = 1; index < MAX_TOKENS; index++) await createPersonalToken({ name: `Script ${index}`, readOnly: false, expiry: 90 });
    await expect(createPersonalToken({ name: "One more", readOnly: false, expiry: 90 })).rejects.toThrow("That's 20 tokens already");
  });

  it("lets a token in until it expires or is revoked, and notes when it was used, once a minute at most", async () => {
    const { token, view } = await createPersonalToken({ name: "Script", readOnly: false, expiry: 30 }, now);
    expect(await verifyPersonalToken(token, now)).toEqual({ id: view.id, name: "Script", readOnly: false });
    expect((await prisma().personalToken.findFirstOrThrow()).lastUsedAt).toEqual(now);
    const later = new Date(now.getTime() + 30 * 1000);
    await verifyPersonalToken(token, later);
    expect((await prisma().personalToken.findFirstOrThrow()).lastUsedAt).toEqual(now);
    const minuteOn = new Date(now.getTime() + 61 * 1000);
    await verifyPersonalToken(token, minuteOn);
    expect((await prisma().personalToken.findFirstOrThrow()).lastUsedAt).toEqual(minuteOn);

    expect(await verifyPersonalToken(token, new Date(now.getTime() + 30 * DAY))).toBeNull();
    expect(await verifyPersonalToken(`${token}x`, now)).toBeNull();
    expect(await verifyPersonalToken(token.slice(TOKEN_PREFIX.length), now)).toBeNull();
    expect(await verifyPersonalToken(undefined, now)).toBeNull();

    expect(await revokePersonalToken(view.id)).toBe(true);
    expect(await revokePersonalToken(view.id)).toBe(false);
    expect(await verifyPersonalToken(token, now)).toBeNull();
  });

  it("are all revoked at once, and by another password, after which they leave the list", async () => {
    const first = await createPersonalToken({ name: "One", readOnly: false, expiry: null });
    await createPersonalToken({ name: "Two", readOnly: true, expiry: null });
    expect(await revokeAllPersonalTokens()).toBe(2);
    expect(await verifyPersonalToken(first.token)).toBeNull();

    const third = await createPersonalToken({ name: "Three", readOnly: false, expiry: null });
    secrets.password = "argon2id:m=19456,t=2,p=1:c2FsdA:bmV3";
    expect(await verifyPersonalToken(third.token)).toBeNull();
    expect(await listPersonalTokens()).toEqual([]);
    expect(await prisma().personalToken.count()).toBe(0);
  });
});
