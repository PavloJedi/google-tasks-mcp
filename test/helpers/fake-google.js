/**
 * fake-google.js — a small in-memory Google Tasks API for tests.
 * The real `googleapis` client talks to it over HTTP, so tests see the exact
 * requests Google would get. All data here is made up.
 *
 * It copies the Google behaviour the tools have to deal with:
 *   - dates must be full RFC 3339 timestamps, "2026-03-01" is a 400
 *   - only the date part of a timestamp counts, and dueMax is exclusive
 *   - tasks completed in Google's own apps are hidden unless showHidden=true
 *   - a page holds at most 100 items, the rest is behind nextPageToken
 */

import { createServer } from "node:http";
import { google } from "googleapis";

const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

class GoogleError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const day = (timestamp) => {
  if (!RFC3339.test(timestamp)) throw new GoogleError(400, "Invalid timestamp.");
  return new Date(timestamp).toISOString().slice(0, 10);
};

function page(items, query) {
  const size = Math.min(Number(query.get("maxResults")) || 20, 100);
  const start = Number(query.get("pageToken")) || 0;
  const next = start + size;
  return {
    items: items.slice(start, next),
    ...(next < items.length && { nextPageToken: String(next) }),
  };
}

export async function startFakeGoogle() {
  const state = {
    lists: [{ id: "inbox", title: "Inbox", updated: "2026-03-01T08:00:00.000Z" }],
    tasks: [],
    requests: [], // { method, path, query, body }
    failWith: null, // { status, message } → every request fails with it
  };
  let nextId = 1;

  function handle(method, path, query, body) {
    if (state.failWith) throw new GoogleError(state.failWith.status, state.failWith.message);
    if (path === "/tasks/v1/users/@me/lists") return page(state.lists, query);

    const [, listId, taskId, action] =
      path.match(/^\/tasks\/v1\/lists\/([^/]+)\/tasks(?:\/([^/]+))?(?:\/(move))?$/) || [];
    if (!listId) throw new GoogleError(404, "Not Found");
    if (listId !== "@default" && !state.lists.some((l) => l.id === listId)) {
      throw new GoogleError(404, "Task list not found.");
    }

    if (method === "GET" && !taskId) {
      const dueMin = query.get("dueMin") && day(query.get("dueMin"));
      const dueMax = query.get("dueMax") && day(query.get("dueMax"));
      const completedMin = query.get("completedMin");
      return page(
        state.tasks.filter((t) => {
          if (t.status === "completed" && query.get("showCompleted") === "false") return false;
          if (t.hidden && query.get("showHidden") !== "true") return false;
          if (completedMin && !(t.completed && t.completed >= completedMin)) return false;
          if (dueMin && !(t.due && day(t.due) >= dueMin)) return false;
          if (dueMax && !(t.due && day(t.due) < dueMax)) return false;
          return true;
        }),
        query,
      );
    }

    if (method === "POST" && !taskId) {
      const task = { ...body, id: `new-${nextId++}` };
      if (task.due) task.due = `${day(task.due)}T00:00:00.000Z`;
      if (query.get("parent")) task.parent = query.get("parent");
      state.tasks.push(task);
      return task;
    }

    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) throw new GoogleError(404, "Task not found.");
    if (method === "GET") return task;
    if (method === "PATCH") {
      if (body.due) body.due = `${day(body.due)}T00:00:00.000Z`;
      return Object.assign(task, body);
    }
    if (method === "DELETE") {
      state.tasks.splice(state.tasks.indexOf(task), 1);
      return null;
    }
    if (method === "POST" && action === "move") {
      task.parent = query.get("parent") || undefined;
      return task;
    }
    throw new GoogleError(404, "Not Found");
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const path = decodeURIComponent(url.pathname);
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    state.requests.push({
      method: req.method,
      path,
      query: Object.fromEntries(url.searchParams),
      body: body && { ...body },
    });

    try {
      const result = handle(req.method, path, url.searchParams, body);
      if (result === null) return res.writeHead(204).end();
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(result));
    } catch (err) {
      const code = err.status || 500;
      res
        .writeHead(code, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: { code, message: err.message } }));
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

/** A real googleapis client that sends its requests to the fake server. */
export function clientFor(rootUrl) {
  const auth = new google.auth.OAuth2("test-client-id", "test-client-secret");
  auth.setCredentials({ access_token: "test-token", expiry_date: Date.now() + 3_600_000 });
  return google.tasks({ version: "v1", auth, rootUrl });
}
