import { describe, it, expect, beforeEach, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createServer } from "../src/index.js";

const EXPECTED_TOOLS = [
  "get_hosts",
  "get_user_info",
  "get_popular_search_queries",
  "get_query_analytics",
  "get_search_queries",
  "get_indexing",
  "get_indexing_history",
  "submit_url",
  "get_recrawl_quota",
  "get_recrawl_task",
  "get_sitemaps",
  "get_diagnostics",
  "get_important_urls",
].sort();

async function connectedClient() {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { server, client };
}

describe("createServer", () => {
  beforeEach(() => {
    process.env.YANDEX_WEBMASTER_TOKEN = "test-token";
    process.env.YANDEX_WEBMASTER_USER_ID = "99";
  });

  it("registers exactly the expected tools", async () => {
    const { server, client } = await connectedClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(EXPECTED_TOOLS);
    await client.close();
    await server.close();
  });

  it("validates input and applies defaults through the MCP client", async () => {
    const { server, client } = await connectedClient();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ hosts: [] }));
    try {
      const invalid = await client.callTool({ name: "get_hosts", arguments: { format: "xml" } });
      expect(invalid.isError).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();

      const result = await client.callTool({ name: "get_hosts", arguments: {} });
      expect(result.content).toEqual([{ type: "text", text: "_(no hosts in this account)_" }]);
      expect(fetchMock.mock.calls[0][0]).toBe("https://api.webmaster.yandex.net/v4/user/99/hosts/");
    } finally {
      fetchMock.mockRestore();
      await client.close();
      await server.close();
    }
  });

  it.each([
    ["INVALID_OAUTH_TOKEN", "invalid or expired"],
    ["ACCESS_FORBIDDEN", "Access denied"],
  ])("explains 403 errors for %s", async (code, message) => {
    delete process.env.YANDEX_WEBMASTER_USER_ID;
    const { server, client } = await connectedClient();
    const mock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(Response.json({ error_code: code }, { status: 403 }));
    try {
      const result = await client.callTool({ name: "get_hosts", arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: "text", text: expect.stringContaining(message) }]);
    } finally {
      mock.mockRestore();
      await client.close();
      await server.close();
    }
  });

  it("marks reads as readOnly and submit_url as a non-read action", async () => {
    const { server, client } = await connectedClient();
    const { tools } = await client.listTools();
    const hosts = tools.find((t) => t.name === "get_hosts");
    const submit = tools.find((t) => t.name === "submit_url");
    expect(hosts?.annotations?.readOnlyHint).toBe(true);
    expect(submit?.annotations?.readOnlyHint).toBe(false);
    await client.close();
    await server.close();
  });

  it("flags the deprecated tool in its description", async () => {
    const { server, client } = await connectedClient();
    const { tools } = await client.listTools();
    const dep = tools.find((t) => t.name === "get_search_queries");
    expect(dep?.description).toMatch(/DEPRECATED/i);
    await client.close();
    await server.close();
  });
});
