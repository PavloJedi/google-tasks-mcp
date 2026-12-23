/**
 * tools.test.js — every tool, called through a real MCP client.
 */

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer } from "../src/server.js";
import { setClient } from "../src/tasks-api.js";
import { clientFor, startFakeGoogle } from "./helpers/fake-google.js";

const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

let fake;
let client;

before(async () => {
  fake = await startFakeGoogle();
  setClient(clientFor(fake.url));

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer().connect(serverSide);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
});

after(async () => {
  await client.close();
  await fake.close();
});

beforeEach(() => {
  fake.state.lists = [{ id: "inbox", title: "Inbox", updated: "2026-03-01T08:00:00.000Z" }];
  fake.state.tasks = [
    { id: "t1", title: "Open PR", status: "needsAction", due: "2026-03-05T00:00:00.000Z" },
    { id: "t2", title: "Write tests", status: "needsAction", due: "2026-03-06T00:00:00.000Z" },
    { id: "t3", title: "Ship it", status: "completed", hidden: true, completed: daysAgo(1) },
    { id: "t4", title: "Old one", status: "completed", hidden: true, completed: daysAgo(30) },
  ];
  fake.state.requests = [];
  fake.state.failWith = null;
});

/** Calls a tool that should succeed and returns its parsed JSON. */
async function call(name, args) {
  const res = await client.callTool({ name, ...(args && { arguments: args }) });
  assert.ok(!res.isError, res.content[0].text);
  return JSON.parse(res.content[0].text);
}

/** Calls a tool that should fail and returns the error text. */
async function callError(name, args) {
  const res = await client.callTool({ name, arguments: args });
  assert.equal(res.isError, true, `expected an error, got: ${res.content[0].text}`);
  return res.content[0].text;
}

const ids = (tasks) => tasks.map((t) => t.id);

// ─── Tools ───────────────────────────────────────────────────────────────────

test("tools/list returns all 8 tools", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "complete_task",
    "create_task",
    "delete_task",
    "get_task",
    "list_task_lists",
    "list_tasks",
    "move_task",
    "update_task",
  ]);
});

test("list_task_lists returns id, title and updated", async () => {
  assert.deepEqual(await call("list_task_lists"), [
    { id: "inbox", title: "Inbox", updated: "2026-03-01T08:00:00.000Z" },
  ]);
});

test("list_tasks hides completed tasks by default", async () => {
  assert.deepEqual(ids(await call("list_tasks", { tasklist_id: "inbox" })), ["t1", "t2"]);
});

test("get_task returns one task", async () => {
  const task = await call("get_task", { tasklist_id: "inbox", task_id: "t1" });
  assert.equal(task.title, "Open PR");
  assert.equal(task.notes, "");
  assert.equal(task.completed, null);
});

test("create_task sends the fields and the parent", async () => {
  const task = await call("create_task", {
    tasklist_id: "inbox",
    title: "Review",
    notes: "Check the diff",
    due: "2026-03-07T00:00:00.000Z",
    parent: "t1",
  });
  assert.equal(task.title, "Review");
  assert.equal(task.parent, "t1");

  const [req] = fake.state.requests;
  assert.equal(req.method, "POST");
  assert.equal(req.query.parent, "t1");
  assert.deepEqual(req.body, {
    title: "Review",
    notes: "Check the diff",
    due: "2026-03-07T00:00:00.000Z",
    status: "needsAction",
  });
});

test("create_task goes to the default list when none is given", async () => {
  await call("create_task", { title: "Quick note" });
  assert.equal(fake.state.requests[0].path, "/tasks/v1/lists/@default/tasks");
});

test("update_task sends only the fields that were passed", async () => {
  const task = await call("update_task", { tasklist_id: "inbox", task_id: "t1", title: "Merge PR" });
  assert.equal(task.title, "Merge PR");
  assert.equal(task.due, "2026-03-05T00:00:00.000Z");
  assert.deepEqual(fake.state.requests[0].body, { title: "Merge PR" });
});

test("complete_task marks the task as completed", async () => {
  const task = await call("complete_task", { tasklist_id: "inbox", task_id: "t1" });
  assert.equal(task.status, "completed");
  assert.ok(task.completed);
});

test("delete_task removes only that task", async () => {
  assert.deepEqual(await call("delete_task", { tasklist_id: "inbox", task_id: "t1" }), {
    deleted: true,
    taskId: "t1",
  });
  assert.deepEqual(ids(fake.state.tasks), ["t2", "t3", "t4"]);
});

test("move_task sends parent and previous", async () => {
  await call("move_task", { tasklist_id: "inbox", task_id: "t2", parent: "t1", previous: "t3" });
  const [req] = fake.state.requests;
  assert.equal(req.path, "/tasks/v1/lists/inbox/tasks/t2/move");
  assert.deepEqual(req.query, { parent: "t1", previous: "t3" });
});

// ─── Google quirks ───────────────────────────────────────────────────────────

test("list_tasks works without arguments", async () => {
  assert.deepEqual(ids(await call("list_tasks")), ["t1", "t2"]);
});

test("list_tasks returns more than one page of tasks", async () => {
  fake.state.tasks = Array.from({ length: 250 }, (_, i) => ({
    id: `t${i}`,
    title: `Task ${i}`,
    status: "needsAction",
  }));
  const tasks = await call("list_tasks", { tasklist_id: "inbox" });
  assert.equal(new Set(ids(tasks)).size, 250);
});

test("list_task_lists returns more than one page of lists", async () => {
  fake.state.lists = Array.from({ length: 120 }, (_, i) => ({ id: `l${i}`, title: `List ${i}` }));
  assert.equal((await call("list_task_lists")).length, 120);
});

test("show_completed adds the last 7 days, also from Google's own apps", async () => {
  const tasks = await call("list_tasks", { tasklist_id: "inbox", show_completed: true });
  assert.deepEqual(ids(tasks), ["t1", "t2", "t3"]);
});

test("completed_min reaches further back", async () => {
  const tasks = await call("list_tasks", {
    tasklist_id: "inbox",
    show_completed: true,
    completed_min: daysAgo(40).slice(0, 10),
  });
  assert.deepEqual(ids(tasks), ["t1", "t2", "t3", "t4"]);
});

test("due_min and due_max accept a plain date, both ends included", async () => {
  const list = (args) => call("list_tasks", { tasklist_id: "inbox", ...args });
  assert.deepEqual(ids(await list({ due_min: "2026-03-06" })), ["t2"]);
  assert.deepEqual(ids(await list({ due_max: "2026-03-05" })), ["t1"]);
  assert.deepEqual(ids(await list({ due_min: "2026-03-05", due_max: "2026-03-06" })), ["t1", "t2"]);
});

test("due_max includes that day for a full timestamp too", async () => {
  for (const due_max of ["2026-03-05T00:00:00.000Z", "2026-03-05T23:59:59+02:00"]) {
    assert.deepEqual(ids(await call("list_tasks", { tasklist_id: "inbox", due_max })), ["t1"]);
  }
});

test("due_max on the last day of a month or year", async () => {
  fake.state.tasks = [{ id: "nye", title: "Party", status: "needsAction", due: "2026-12-31T00:00:00.000Z" }];
  assert.deepEqual(ids(await call("list_tasks", { due_max: "2026-12-31" })), ["nye"]);
  assert.deepEqual(ids(await call("list_tasks", { due_max: "2026-12-30" })), []);
});

test("create_task and update_task accept a plain date", async () => {
  const created = await call("create_task", { title: "Review", due: "2026-03-07" });
  assert.equal(created.due, "2026-03-07T00:00:00.000Z");
  const updated = await call("update_task", { tasklist_id: "inbox", task_id: "t1", due: "2026-03-08" });
  assert.equal(updated.due, "2026-03-08T00:00:00.000Z");
});

test("a due date keeps its day whatever the time zone", async () => {
  const task = await call("create_task", { title: "Review", due: "2026-03-07T00:00:00+02:00" });
  assert.equal(task.due, "2026-03-07T00:00:00.000Z");
});

// ─── Errors ──────────────────────────────────────────────────────────────────

test("a date that doesn't exist is refused before calling Google", async () => {
  for (const due of ["tomorrow", "2026-02-31", "05.03.2026"]) {
    assert.match(await callError("create_task", { title: "Review", due }), /YYYY-MM-DD/);
  }
  assert.equal(fake.state.requests.length, 0);
});

test("a missing or empty required argument is refused before calling Google", async () => {
  assert.match(await callError("create_task", { notes: "no title" }), /title/);
  assert.match(await callError("get_task", { tasklist_id: "inbox" }), /task_id/);
  assert.match(await callError("delete_task", { tasklist_id: "inbox", task_id: "" }), /task_id/);
  assert.equal(fake.state.requests.length, 0);
});

test("a Google error reaches the agent as a tool error", async () => {
  assert.match(await callError("get_task", { tasklist_id: "inbox", task_id: "nope" }), /Task not found/);

  fake.state.failWith = { status: 403, message: "Quota exceeded." };
  assert.match(await callError("list_tasks", { tasklist_id: "inbox" }), /Quota exceeded/);
});

test("an unknown tool is a tool error", async () => {
  assert.match(await callError("drop_everything", {}), /Unknown tool/);
});
