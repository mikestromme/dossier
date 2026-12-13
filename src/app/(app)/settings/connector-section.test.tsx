import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/toast";
import { copyText } from "@/lib/copy-text";

import { addConnectorRedirect, disconnectApps, makePersonalToken, removeConnectorRedirect, revokeToken, setConnector } from "./actions";
import { ConnectorSection } from "./connector-section";

vi.mock("./actions", () => ({
  setConnector: vi.fn(async ({ on }: { on: boolean }) => ({ ok: true, data: { on } })),
  disconnectApps: vi.fn(async () => ({ ok: true, data: null, toast: "Every app is disconnected." })),
  addConnectorRedirect: vi.fn(async ({ uri }: { uri: string }) => ({ ok: true, data: { redirects: [uri] } })),
  removeConnectorRedirect: vi.fn(async () => ({ ok: true, data: { redirects: [] } })),
  makePersonalToken: vi.fn(),
  revokeToken: vi.fn(async () => ({ ok: true, data: { tokens: [] }, toast: "Token revoked." })),
}));
vi.mock("@/components/toast", () => ({ toast: vi.fn(), toastResult: (result: unknown) => result }));
vi.mock("@/lib/copy-text", () => ({ copyText: vi.fn(async () => true) }));

const ADDRESS = "https://dossier.example/api/mcp";
const TOKEN = "dossier_pat_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG";
const script = { id: "t1", name: "Morning script", readOnly: true, expires: "Expires 12 Jan 2027", expired: false, lastUsed: "Not used yet" };

beforeEach(() => vi.clearAllMocks());

describe("Settings → MCP connector (#221, #281)", () => {
  it("is off until it's turned on, and then shows the address to add in an app", async () => {
    const user = userEvent.setup();
    render(<ConnectorSection initial={{ on: false, redirects: [], tokens: [] }} address={ADDRESS} />);
    expect(screen.getByRole("heading", { name: "MCP connector" })).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: "Let apps connect" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toHaveAccessibleDescription("Off. The connector's addresses aren't open on this server.");
    expect(screen.queryByText(ADDRESS)).not.toBeInTheDocument();

    await user.click(toggle);
    expect(setConnector).toHaveBeenCalledWith({ on: true });
    expect(screen.getByText(ADDRESS)).toBeInTheDocument();
    expect(screen.getByText(/claude mcp add --transport http dossier https:\/\/dossier\.example\/api\/mcp/)).toBeInTheDocument();
    // A public HTTPS address needs no warning.
    expect(screen.queryByRole("note")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(copyText).toHaveBeenCalledWith(ADDRESS);
    expect(toast).toHaveBeenCalledWith("Address copied.");
  });

  it("turns it off again, and puts the switch back when that fails", async () => {
    const user = userEvent.setup();
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [] }} address={ADDRESS} />);
    vi.mocked(setConnector).mockResolvedValueOnce({ ok: false, error: "Something went wrong on the server. Please try again." });
    await user.click(screen.getByRole("switch", { name: "Let apps connect" }));
    expect(setConnector).toHaveBeenCalledWith({ on: false });
    expect(screen.getByRole("switch", { name: "Let apps connect" })).toHaveAttribute("aria-checked", "true");
  });

  it("says Claude on the web and cloud apps need a public HTTPS address, which a local one isn't", () => {
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [] }} address="http://localhost:3000/api/mcp" />);
    expect(screen.getByRole("note")).toHaveTextContent(/This is a local address\. Claude on the web, Desktop and mobile, and apps in the cloud such as n8n Cloud, reach Dossier from their own servers/);
  });

  it("adds and removes other apps' callback addresses", async () => {
    const user = userEvent.setup();
    const n8n = "https://n8n.example/rest/oauth2-credential/callback";
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [] }} address={ADDRESS} />);
    await user.type(screen.getByLabelText("Callback address"), `${n8n}{Enter}`);
    expect(addConnectorRedirect).toHaveBeenCalledWith({ uri: n8n });
    expect(screen.getByRole("list", { name: "Apps' callback addresses" })).toHaveTextContent(n8n);
    expect(screen.getByLabelText("Callback address")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: `Remove ${n8n}` }));
    expect(removeConnectorRedirect).toHaveBeenCalledWith({ uri: n8n });
    expect(screen.queryByRole("list", { name: "Apps' callback addresses" })).not.toBeInTheDocument();
  });

  it("makes a personal token, shows it once with Copy, and lists it (E38-6)", async () => {
    const user = userEvent.setup();
    vi.mocked(makePersonalToken).mockResolvedValueOnce({ ok: true, data: { token: TOKEN, view: script, tokens: [script] } });
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [] }} address={ADDRESS} />);
    expect(screen.getByRole("heading", { name: "Personal tokens" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Personal tokens" })).not.toBeInTheDocument();
    // Read and write, for 90 days, unless chosen otherwise.
    expect(screen.getByRole("radio", { name: "Read and write" })).toBeChecked();
    expect(screen.getByLabelText("Expires after")).toHaveValue("90");
    expect(within(screen.getByLabelText("Expires after")).getAllByRole("option").map((option) => option.textContent)).toEqual(["30 days", "90 days", "365 days", "No expiry"]);

    await user.type(screen.getByLabelText("Name"), "Morning script");
    await user.click(screen.getByRole("radio", { name: "Read only" }));
    await user.selectOptions(screen.getByLabelText("Expires after"), "30 days");
    await user.click(screen.getByRole("button", { name: "Make a token" }));
    expect(makePersonalToken).toHaveBeenCalledWith({ name: "Morning script", readOnly: true, expiry: 30 });

    expect(screen.getByRole("status")).toHaveTextContent("Copy the token for Morning script now. It isn't shown again.");
    expect(screen.getByLabelText("The new token")).toHaveTextContent(TOKEN);
    await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Copy" }));
    expect(copyText).toHaveBeenCalledWith(TOKEN);
    expect(toast).toHaveBeenCalledWith("Token copied.");
    expect(screen.getByRole("list", { name: "Personal tokens" })).toHaveTextContent("Morning scriptRead only · Expires 12 Jan 2027 · Not used yet");
    expect(screen.getByLabelText("Name")).toHaveValue("");

    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(TOKEN)).not.toBeInTheDocument();
    // No expiry is one too, and the access chosen stays for the next one.
    vi.mocked(makePersonalToken).mockResolvedValueOnce({ ok: true, data: { token: TOKEN, view: { ...script, name: "Other" }, tokens: [script] } });
    await user.selectOptions(screen.getByLabelText("Expires after"), "No expiry");
    await user.type(screen.getByLabelText("Name"), "Other");
    await user.click(screen.getByRole("button", { name: "Make a token" }));
    expect(makePersonalToken).toHaveBeenLastCalledWith({ name: "Other", readOnly: true, expiry: null });
  });

  it("revokes a token once that's confirmed (E38-6)", async () => {
    const user = userEvent.setup();
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [script, { ...script, id: "t2", name: "Dashboard", readOnly: false, expires: "Doesn't expire", lastUsed: "Last used today" }] }} address={ADDRESS} />);
    expect(screen.getByRole("list", { name: "Personal tokens" })).toHaveTextContent("DashboardRead and write · Doesn't expire · Last used today");

    await user.click(screen.getByRole("button", { name: "Revoke Morning script" }));
    const dialog = screen.getByRole("alertdialog", { name: "Revoke “Morning script”?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(revokeToken).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Revoke Morning script" }));
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Revoke token" }));
    expect(revokeToken).toHaveBeenCalledWith({ id: "t1" });
    expect(screen.queryByRole("list", { name: "Personal tokens" })).not.toBeInTheDocument();
  });

  it("disconnects every app, and empties the list of personal tokens, which are revoked", async () => {
    const user = userEvent.setup();
    render(<ConnectorSection initial={{ on: true, redirects: [], tokens: [script] }} address={ADDRESS} />);
    expect(screen.getByRole("list", { name: "Personal tokens" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Disconnect all apps" }));
    expect(disconnectApps).toHaveBeenCalledWith({});
    expect(screen.queryByRole("list", { name: "Personal tokens" })).not.toBeInTheDocument();
  });
});
