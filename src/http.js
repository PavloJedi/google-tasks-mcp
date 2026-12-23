/**
 * Google Tasks MCP Server — remote HTTP entry (Streamable HTTP transport).
 * Use this to run the server on Railway (or any host) and add it to Claude
 * as a custom connector.
 *
 * Endpoint: POST /mcp/<MCP_SECRET>
 * The secret in the path is the only protection, so keep the URL private.
 *
 * Env:
 *   MCP_SECRET            — long random string (required, min 32 chars)
 *   GOOGLE_CLIENT_ID      — OAuth client ID
 *   GOOGLE_CLIENT_SECRET  — OAuth client secret
 *   GOOGLE_REFRESH_TOKEN  — from `npm run auth`
 *   PORT                  — set by Railway automatically
 */

import { createServer } from "http";
import { timingSafeEqual } from "crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createMcpServer } from "./server.js";

const PORT = Number(process.env.PORT) || 3000;
const SECRET = process.env.MCP_SECRET || "";
const MAX_BODY_BYTES = 1_000_000;

if (SECRET.length < 32) {
  console.error("❌ MCP_SECRET is missing or shorter than 32 characters. Refusing to start.");
  process.exit(1);
}

function secretMatches(candidate) {
  const a = Buffer.from(candidate);
  const b = Buffer.from(SECRET);
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendRpcError(res, status, code, message) {
  sendJson(res, status, { jsonrpc: "2.0", error: { code, message }, id: null });
}

/** Returns the body as a string, or null if it is over the limit. */
async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    // Keep reading past the limit, otherwise the connection may reset before the client sees the 413.
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf-8");
}

const httpServer = createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    // Paths like "//" don't parse. Uncaught, this would stop the whole process.
    return sendJson(res, 400, { error: "Bad request" });
  }

  if (url.pathname === "/health") return sendJson(res, 200, { ok: true });

  const match = url.pathname.match(/^\/mcp\/([^/]+)\/?$/);
  if (!match || !secretMatches(match[1])) return sendJson(res, 404, { error: "Not found" });

  // Stateless mode: one server + transport per request, no sessions.
  if (req.method !== "POST") return sendRpcError(res, 405, -32000, "Method not allowed.");

  try {
    const raw = await readBody(req);
    if (raw === null) return sendRpcError(res, 413, -32000, "Request body is too large.");

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return sendRpcError(res, 400, -32700, "Parse error: the body is not valid JSON.");
    }

    const server = createMcpServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (err) {
    console.error("MCP request failed:", err.message);
    if (!res.headersSent) sendRpcError(res, 500, -32603, "Internal server error");
  }
});

httpServer.listen(PORT, () => {
  console.log(`✅ google-tasks-mcp (HTTP) listening on :${PORT}, endpoint /mcp/<MCP_SECRET>`);
});
