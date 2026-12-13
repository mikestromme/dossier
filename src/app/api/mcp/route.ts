import { createMcpHandler } from "@modelcontextprotocol/server";

import { connectorSince, mcpUrl, SCOPE, verifyAccessToken } from "@/lib/connector/oauth";
import { TOKEN_PREFIX, verifyPersonalToken } from "@/lib/connector/personal-tokens";
import { createDossierServer } from "@/lib/connector/tools";
import { publicOrigin } from "@/lib/google/origin";
import { logServerError } from "@/lib/log";

// The Claude connector (#221): Dossier as a remote MCP server (Streamable
// HTTP) at /api/mcp, for Claude's custom connectors. Each request gets a
// server of its own, without an MCP session, for the 2025 protocol Claude
// speaks today and the 2026-07-28 one. It answers 404 while the connector is
// off in Settings, and needs an access token from Dossier's own sign-in
// (src/lib/connector/oauth.ts) or a personal token made in Settings → MCP
// connector (E38-5, personal-tokens.ts); the proxy lets it through without a
// session.

// The address links in answers point to, and whether the token only reads, come along with the token's details.
const handler = createMcpHandler(
  ({ authInfo }) => createDossierServer(typeof authInfo?.extra?.origin === "string" ? authInfo.extra.origin : "", { readOnly: authInfo?.extra?.readOnly === true }),
  { onerror: (error) => logServerError("MCP connector", error) },
);

/** Who's asking: an app that signed in, or a personal token, read-only or not. */
async function accessFor(token: string | undefined): Promise<{ clientId: string; readOnly: boolean } | null> {
  if (token?.startsWith(TOKEN_PREFIX)) {
    const personal = await verifyPersonalToken(token);
    return personal && { clientId: `personal-token:${personal.id}`, readOnly: personal.readOnly };
  }
  const access = await verifyAccessToken(token);
  return access && { clientId: access.clientId, readOnly: false };
}

/** "Sign in first", with where the app finds out how (RFC 9728). Any MCP app gets it, not only Claude (#281). */
function unauthorized(origin: string): Response {
  return Response.json(
    { error: "invalid_token", error_description: "Connect this app to Dossier first." },
    { status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPE}"` } },
  );
}

async function handle(request: Request): Promise<Response> {
  if (!(await connectorSince())) return new Response(null, { status: 404 });
  const origin = publicOrigin(request);
  const token = /^Bearer\s+(\S.*)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const access = await accessFor(token);
  if (!access) return unauthorized(origin);
  try {
    return await handler.fetch(request, { authInfo: { token: token!, clientId: access.clientId, scopes: [SCOPE], extra: { origin, readOnly: access.readOnly } } });
  } catch (error) {
    logServerError(`MCP connector ${mcpUrl(origin)}`, error);
    return Response.json({ jsonrpc: "2.0", error: { code: -32603, message: "Dossier couldn't answer that." }, id: null }, { status: 500 });
  }
}

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
