// api/mcp/[secret].js: Claude's connector endpoint (MCP over Streamable HTTP, stateless).
// URL: https://locked-in-20.vercel.app/api/mcp/<MCP_SECRET>. A wrong secret gets 404, so the URL is the key.
// Env: MCP_SECRET (64 hex chars, Sensitive), optional TRACKER_TZ (default America/Los_Angeles), DAILY_TARGET (default 1800).
// Storage env is shared with api/data.js (see lib/store.js). The tools themselves live in lib/mcp.js.

import { timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "../../lib/mcp.js";

function secretOk(given) {
  const expected = process.env.MCP_SECRET || "";
  if (expected.length < 32 || typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (!secretOk(req.query.secret)) {
    res.status(404).send("Not found");
    return;
  }
  if (req.method !== "POST") {
    // Stateless server: no standalone SSE stream or session teardown.
    res.status(405).setHeader("Allow", "POST").json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    });
    return;
  }

  const server = buildServer({
    timeZone: process.env.TRACKER_TZ || undefined,
    target: Number(process.env.DAILY_TARGET) || undefined,
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}
