// What a personal token can be made with (E38-6), for Settings → MCP
// connector and for src/lib/connector/personal-tokens.ts.

/** The expiries a token can be made with, in days; null for none. */
export type TokenExpiry = 30 | 90 | 365 | null;

export const TOKEN_EXPIRIES: readonly { days: TokenExpiry; label: string }[] = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 365, label: "365 days" },
  { days: null, label: "No expiry" },
];

export const DEFAULT_TOKEN_EXPIRY: TokenExpiry = 90;

export const TOKEN_NAME_MAX = 60;

/** What the list shows of a token; the dates as words the server wrote. */
export type PersonalTokenView = {
  id: string;
  name: string;
  readOnly: boolean;
  /** "Expires 13 Mar 2027", "Expired 3 Jan" or "Doesn't expire". */
  expires: string;
  expired: boolean;
  /** "Last used 13 Dec", "Last used today" or "Not used yet". */
  lastUsed: string;
};
