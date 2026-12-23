/**
 * http.test.js — src/http.js in a real process: secret, bad requests, MCP over HTTP.
 */

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { startFakeGoogle } from "./helpers/fake-google.js";

const ENTRY = fileURLToPath(new URL("./helpers/http-entry.js", import.meta.url));
const SECRET = "test-secret-test-secret-test-secret";
const PING = { jsonrpc: "2.0", id: 1, method: "tools/list" };

let fake;
let port;
let child;

function spawnServer(env) {
  return spawn(process.execPath, [ENTRY], {
    env: { PATH: process.env.PATH, FAKE_GOOGLE_URL: fake.url, ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function stop(proc) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill();
  await new Promise((resolve) => proc.once("exit", resolve));
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Sends the path exactly as given (fetch would normalize it). */
function send(path, { method = "GET", body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers, agent: false }, async (res) => {
      let text = "";
      for await (const chunk of res) text += chunk;
      resolve({ status: res.statusCode, text });
    });
    req.on("error", reject);
    req.end(body);
  });
}

const post = (path, body) =>
  send(path, {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "Content-Length": Buffer.byteLength(body),
    },
  });

before(async () => {
  fake = await startFakeGoogle();
  port = await freePort();
});

// A fresh process per test, so one crash doesn't fail the rest.
beforeEach(async () => {
  await stop(child);
  child = spawnServer({ PORT: String(port), MCP_SECRET: SECRET });
  const exited = new Promise((_, reject) =>
    child.once("exit", (code) => reject(new Error(`server exited with ${code}`))),
  );
  exited.catch(() => {});
  await Promise.race([exited, new Promise((resolve) => child.stdout.once("data", resolve))]);
});

after(async () => {
  await stop(child);
  await fake.close();
});

test("GET /health is open", async () => {
  assert.deepEqual(await send("/health"), { status: 200, text: '{"ok":true}' });
});

test("a real MCP client can list and create tasks", async () => {
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp/${SECRET}`)),
  );
  assert.equal((await client.listTools()).tools.length, 8);

  await client.callTool({ name: "create_task", arguments: { title: "Over HTTP" } });
  const res = await client.callTool({ name: "list_tasks", arguments: { tasklist_id: "inbox" } });
  assert.deepEqual(JSON.parse(res.content[0].text).map((t) => t.title), ["Over HTTP"]);
  await client.close();
});

test("one curl-style POST works without a handshake", async () => {
  const res = await post(`/mcp/${SECRET}`, JSON.stringify(PING));
  assert.equal(res.status, 200);
  assert.match(res.text, /list_task_lists/);

  // The curl example from the README: a tool call with no arguments.
  const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "list_task_lists" } };
  assert.match((await post(`/mcp/${SECRET}`, JSON.stringify(call))).text, /Inbox/);
});

test("a wrong or missing secret is a 404", async () => {
  const wrong = SECRET.replace("t", "x");
  for (const path of [`/mcp/${wrong}`, `/mcp/${SECRET}x`, "/mcp/", "/mcp", "/"]) {
    const res = await post(path, JSON.stringify(PING));
    assert.equal(res.status, 404, path);
    assert.doesNotMatch(res.text, /list_task_lists/);
  }
});

test("GET on the MCP endpoint is a 405", async () => {
  assert.equal((await send(`/mcp/${SECRET}`)).status, 405);
});

test("a malformed path doesn't take the server down", async () => {
  const res = await send("//").catch((err) => ({ status: err.code }));
  assert.equal(res.status, 400);
  assert.equal((await send("/health")).status, 200);
});

test("a body that isn't JSON is a 400", async () => {
  for (const body of ["{not json", ""]) {
    const res = await post(`/mcp/${SECRET}`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(JSON.parse(res.text).error.code, -32700);
  }
});

test("a body over 1 MB is a 413", async () => {
  const res = await post(`/mcp/${SECRET}`, JSON.stringify({ ...PING, pad: "x".repeat(1_100_000) }));
  assert.equal(res.status, 413);
});

test("the server refuses to start with a missing or short secret", async () => {
  for (const MCP_SECRET of [undefined, "short"]) {
    const proc = spawnServer({ PORT: String(await freePort()), ...(MCP_SECRET && { MCP_SECRET }) });
    let stderr = "";
    proc.stderr.on("data", (chunk) => (stderr += chunk));
    const code = await new Promise((resolve) => proc.once("close", resolve));
    assert.equal(code, 1);
    assert.match(stderr, /MCP_SECRET/);
  }
});
