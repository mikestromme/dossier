import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { ActionError } from "@/lib/action";
import { passwordFingerprint } from "@/lib/auth/session";
import { formatShortDate } from "@/lib/dates";
import { prisma } from "@/lib/prisma";

import { TOKEN_NAME_MAX, type PersonalTokenView, type TokenExpiry } from "./token-options";

// Personal tokens (E38-5, public #104): a script or another MCP app uses the
// connector at /api/mcp with one, in place of Dossier's sign-in. Each is
// named, shown once and kept only as its SHA-256, read-only or read-and-write,
// with an expiry chosen when it's made. Disconnect all apps revokes them all,
// and so does another DOSSIER_PASSWORD or DOSSIER_SECRET: each keeps the
// password fingerprint it was made with. While the connector is off, the
// route answers 404 to them as to everything else.

/** What every personal token starts with, so the route knows it from a sign-in's token. */
export const TOKEN_PREFIX = "dossier_pat_";

export const MAX_TOKENS = 20;

/** Last used is written at most once a minute, not on every call. */
const LAST_USED_EVERY_MS = 60 * 1000;

const hashOf = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

type Row = { id: string; name: string; readOnly: boolean; expiresAt: Date | null; lastUsedAt: Date | null };

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** What the list shows of a token, its dates in words, in the server's time zone as the page is. */
function viewOf(row: Row, now: Date): PersonalTokenView {
  const expired = row.expiresAt !== null && row.expiresAt <= now;
  return {
    id: row.id,
    name: row.name,
    readOnly: row.readOnly,
    expires: row.expiresAt ? `${expired ? "Expired" : "Expires"} ${formatShortDate(row.expiresAt, now)}` : "Doesn't expire",
    expired,
    lastUsed: row.lastUsedAt ? `Last used ${sameDay(row.lastUsedAt, now) ? "today" : formatShortDate(row.lastUsedAt, now)}` : "Not used yet",
  };
}

/** Makes a token: the token itself, to show once, and what the list shows of it. */
export async function createPersonalToken(
  { name, readOnly, expiry }: { name: string; readOnly: boolean; expiry: TokenExpiry },
  now = new Date(),
): Promise<{ token: string; view: PersonalTokenView }> {
  const named = name.replace(/\s+/g, " ").trim();
  if (!named) throw new ActionError("Name the token first, after the script or app it's for.");
  if (named.length > TOKEN_NAME_MAX) throw new ActionError(`A token's name can be up to ${TOKEN_NAME_MAX} characters.`);
  await forgetOtherPasswords();
  if ((await prisma.personalToken.count()) >= MAX_TOKENS) throw new ActionError(`That's ${MAX_TOKENS} tokens already. Revoke one first.`);
  if (await prisma.personalToken.findUnique({ where: { name: named }, select: { id: true } })) {
    throw new ActionError("There's a token by that name already. Give this one another name, or revoke that one first.");
  }
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  const row = await prisma.personalToken.create({
    data: {
      name: named,
      hash: hashOf(token),
      readOnly,
      passwordFingerprint: passwordFingerprint(),
      expiresAt: expiry === null ? null : new Date(now.getTime() + expiry * 24 * 60 * 60 * 1000),
      createdAt: now,
    },
  });
  return { token, view: viewOf(row, now) };
}

/** The tokens, newest first. Those made with another password are revoked already, and go. */
export async function listPersonalTokens(now = new Date()): Promise<PersonalTokenView[]> {
  await forgetOtherPasswords();
  const rows = await prisma.personalToken.findMany({ orderBy: { createdAt: "desc" } });
  return rows.map((row) => viewOf(row, now));
}

/** Revokes one token; false when it was gone already. */
export async function revokePersonalToken(id: string): Promise<boolean> {
  const { count } = await prisma.personalToken.deleteMany({ where: { id } });
  return count > 0;
}

/** Revokes every token (Disconnect all apps). */
export async function revokeAllPersonalTokens(): Promise<number> {
  const { count } = await prisma.personalToken.deleteMany();
  return count;
}

/**
 * The token a bearer token is, when it's one that works now: not expired,
 * not revoked, and made with the current password. Notes when it was used.
 */
export async function verifyPersonalToken(token: string | null | undefined, now = new Date()): Promise<{ id: string; name: string; readOnly: boolean } | null> {
  if (!token?.startsWith(TOKEN_PREFIX)) return null;
  const row = await prisma.personalToken.findUnique({ where: { hash: hashOf(token) } });
  if (!row || row.passwordFingerprint !== passwordFingerprint() || (row.expiresAt && row.expiresAt <= now)) return null;
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() >= LAST_USED_EVERY_MS) {
    await prisma.personalToken.updateMany({ where: { id: row.id }, data: { lastUsedAt: now } });
  }
  return { id: row.id, name: row.name, readOnly: row.readOnly };
}

/** Tokens made with another DOSSIER_PASSWORD or DOSSIER_SECRET no longer work: they go from the list. */
async function forgetOtherPasswords(): Promise<void> {
  await prisma.personalToken.deleteMany({ where: { passwordFingerprint: { not: passwordFingerprint() } } });
}
