/**
 * tasks-api.js — Thin wrapper around Google Tasks REST API.
 * Returns plain JS objects, handles token refresh automatically via googleapis.
 */

import { google } from "googleapis";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const TOKENS_PATH = join(ROOT, ".tokens.json");
const CREDS_PATH = join(ROOT, ".credentials.json");

// ─── Build authenticated client ──────────────────────────────────────────────
// Two ways to provide credentials:
//   1. Env vars (remote deploy, e.g. Railway):
//      GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN
//   2. Files (local): .credentials.json + .tokens.json (created by `npm run auth`)
let cachedClient = null;

/** Use a ready-made googleapis client instead of building one. Tests point it at a fake Google. */
export function setClient(client) {
  cachedClient = client;
}

function buildClient() {
  if (cachedClient) return cachedClient;

  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN } = process.env;

  if (GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET && GOOGLE_REFRESH_TOKEN) {
    const auth = new google.auth.OAuth2(GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET);
    auth.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });
    cachedClient = google.tasks({ version: "v1", auth });
    return cachedClient;
  }

  if (!existsSync(CREDS_PATH)) throw new Error("Missing .credentials.json (or GOOGLE_* env vars) — run: npm run auth");
  if (!existsSync(TOKENS_PATH)) throw new Error("Missing .tokens.json (or GOOGLE_* env vars) — run: npm run auth");

  const creds = JSON.parse(readFileSync(CREDS_PATH, "utf-8"));
  const { client_id, client_secret } = creds.installed || creds.web;

  const auth = new google.auth.OAuth2(client_id, client_secret);
  const tokens = JSON.parse(readFileSync(TOKENS_PATH, "utf-8"));
  auth.setCredentials(tokens);

  // Auto-save refreshed tokens
  auth.on("tokens", (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    writeFileSync(TOKENS_PATH, JSON.stringify(merged, null, 2));
  });

  cachedClient = google.tasks({ version: "v1", auth });
  return cachedClient;
}

// ─── API methods ─────────────────────────────────────────────────────────────

/** List all task lists */
export async function listTaskLists() {
  const api = buildClient();
  const items = await listAll((pageToken) => api.tasklists.list({ maxResults: 100, pageToken }));
  return items.map((l) => ({
    id: l.id,
    title: l.title,
    updated: l.updated,
  }));
}

/**
 * List tasks in a task list.
 * @param {string} tasklistId - use "@default" for the default list
 * @param {object} opts - showCompleted, completedMin, dueMin, dueMax (dates, both ends included)
 */
export async function listTasks(tasklistId = "@default", opts = {}) {
  const api = buildClient();
  const list = (filter) =>
    listAll((pageToken) =>
      api.tasks.list({
        tasklist: tasklistId,
        maxResults: 100,
        pageToken,
        dueMin: toTimestamp(opts.dueMin),
        dueMax: toTimestamp(opts.dueMax, 1), // Google excludes the dueMax day itself
        ...filter,
      }),
    );

  const open = await list({ showCompleted: false });
  if (!opts.showCompleted) return open.map(formatTask);

  // Google keeps completed tasks for years, so a full list can be too big for
  // an agent to read. Without completedMin, return only the recent ones.
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const completed = await list({
    showCompleted: true,
    showHidden: true, // tasks completed in Google's own apps are "hidden"
    completedMin: toTimestamp(opts.completedMin) || weekAgo,
  });
  return [...open, ...completed.filter((t) => t.status === "completed")].map(formatTask);
}

/**
 * Get a single task.
 */
export async function getTask(tasklistId, taskId) {
  const api = buildClient();
  const res = await api.tasks.get({ tasklist: tasklistId, task: taskId });
  return formatTask(res.data);
}

/**
 * Create a new task.
 * @param {string} tasklistId
 * @param {object} task - { title, notes, due (date), parent (taskId) }
 */
export async function createTask(tasklistId = "@default", task) {
  const api = buildClient();
  const body = {
    title: task.title,
    notes: task.notes,
    due: toTimestamp(task.due),
    status: "needsAction",
  };
  const params = { tasklist: tasklistId, requestBody: body };
  if (task.parent) params.parent = task.parent;
  const res = await api.tasks.insert(params);
  return formatTask(res.data);
}

/**
 * Update a task (partial — only provided fields are changed).
 * @param {string} tasklistId
 * @param {string} taskId
 * @param {object} updates - { title, notes, due, status ('needsAction'|'completed') }
 */
export async function updateTask(tasklistId, taskId, updates) {
  const api = buildClient();
  const body = {};
  if (updates.title !== undefined) body.title = updates.title;
  if (updates.notes !== undefined) body.notes = updates.notes;
  if (updates.due !== undefined) body.due = toTimestamp(updates.due);
  if (updates.status !== undefined) body.status = updates.status;
  if (updates.status === "completed") body.completed = new Date().toISOString();
  const res = await api.tasks.patch({ tasklist: tasklistId, task: taskId, requestBody: body });
  return formatTask(res.data);
}

/**
 * Mark a task as completed.
 */
export async function completeTask(tasklistId, taskId) {
  return updateTask(tasklistId, taskId, { status: "completed" });
}

/**
 * Delete a task permanently.
 */
export async function deleteTask(tasklistId, taskId) {
  const api = buildClient();
  await api.tasks.delete({ tasklist: tasklistId, task: taskId });
  return { deleted: true, taskId };
}

/**
 * Move a task (reorder or reparent).
 */
export async function moveTask(tasklistId, taskId, opts = {}) {
  const api = buildClient();
  const res = await api.tasks.move({
    tasklist: tasklistId,
    task: taskId,
    parent: opts.parent,
    previous: opts.previous,
  });
  return formatTask(res.data);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Follows nextPageToken until the last page and returns all items. */
async function listAll(fetchPage) {
  const items = [];
  let pageToken;
  do {
    const { data } = await fetchPage(pageToken);
    items.push(...(data.items || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return items;
}

/**
 * Turns "2026-03-01" or a full timestamp into the midnight UTC timestamp Google
 * expects. Google keeps only the date, so the day is taken as written.
 */
function toTimestamp(value, addDays = 0) {
  if (!value) return value;
  const [, day] = /^(\d{4}-\d{2}-\d{2})(T.*)?$/.exec(value) || [];
  const date = new Date(`${day}T00:00:00.000Z`);
  // The second check catches dates like 2026-02-31, which JS rolls over to March.
  if (Number.isNaN(date.getTime()) || !date.toISOString().startsWith(day)) {
    throw new Error(`Invalid date "${value}". Use YYYY-MM-DD, e.g. 2026-03-01.`);
  }
  date.setUTCDate(date.getUTCDate() + addDays);
  return date.toISOString();
}

function formatTask(t) {
  return {
    id: t.id,
    title: t.title || "",
    notes: t.notes || "",
    status: t.status, // "needsAction" | "completed"
    due: t.due || null,
    completed: t.completed || null,
    parent: t.parent || null,
    position: t.position || null,
    updated: t.updated,
    selfLink: t.selfLink,
  };
}
