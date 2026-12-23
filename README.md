# google-tasks-mcp

[![CI](https://github.com/PavloJedi/google-tasks-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/PavloJedi/google-tasks-mcp/actions/workflows/ci.yml)

MCP server for the Google Tasks API. It allows any AI agent (Claude, Cursor, and others) to read, create, update, and delete tasks via Google Tasks.

It runs in two ways from the same code:

- **Locally over stdio** for Claude Desktop, Claude Code, Cursor and other agents on your computer.
- **Remotely over HTTP** as a Claude custom connector, so it also works on the web and on a phone.

## Tools

| Tool | What it does |
|------|--------------|
| `list_task_lists` | Lists all task lists |
| `list_tasks` | Lists tasks from a list (filters: `due_min`, `due_max`, `show_completed`, `completed_min`) |
| `get_task` | Returns a single task by ID |
| `create_task` | Creates a task (`title`, `notes`, `due`, `parent`) |
| `update_task` | Updates any task field |
| `complete_task` | Marks a task as completed |
| `delete_task` | Permanently deletes a task |
| `move_task` | Moves/reorders a task |

Dates are plain days like `2026-03-01`, and `due_max` includes that day. Google Tasks keeps no time of day.

`show_completed` adds tasks completed in the last 7 days. Pass `completed_min` to go further back.

---

## Example

You ask your agent:

> What do I have to finish by Friday? Add "Update the changelog" for Thursday.

It reads the list with `list_tasks`:

```json
{ "tasklist_id": "@default", "due_max": "2026-03-06" }
```

```json
[
  {
    "id": "dGFzay0x",
    "title": "Open PR",
    "notes": "",
    "status": "needsAction",
    "due": "2026-03-05T00:00:00.000Z",
    "completed": null,
    "parent": null,
    "position": "00000000000000000000",
    "updated": "2026-03-01T08:00:00.000Z",
    "selfLink": "https://www.googleapis.com/tasks/v1/lists/..."
  }
]
```

Then it adds the new task with `create_task` and gets the same kind of object back:

```json
{ "title": "Update the changelog", "due": "2026-03-05" }
```

And it answers: "One task is due by Friday: Open PR, on Thursday. I added Update the changelog for Thursday too."

If a call fails, the agent gets the reason as a tool error, for example `Error: Invalid date "tomorrow". Use YYYY-MM-DD, e.g. 2026-03-01.`

---

## Setup (one-time)

### 1. Google Cloud Console

1. Go to [console.cloud.google.com](https://console.cloud.google.com/)
2. **Create a project** (or select an existing one)
3. Open **APIs & Services -> Library** -> find **"Tasks API"** -> Enable
4. Open **APIs & Services -> Credentials**
5. **Create Credentials -> OAuth client ID**
   - Application type: **Desktop app**
   - Name: `google-tasks-mcp`
6. Download the JSON file -> rename it to `.credentials.json` -> place it in the project root

### 2. Install dependencies

```bash
npm install
```

### 3. Authorize (one-time)

```bash
npm run auth
```

A browser window will open -> approve Google access -> tokens will be saved to `.tokens.json`.
After this, re-authorization is not required because tokens are refreshed automatically.

---

## Connect to Claude Desktop

Open `claude_desktop_config.json`:

- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add:

```json
{
  "mcpServers": {
    "google-tasks": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js"]
    }
  }
}
```

Restart Claude Desktop -> new tools will appear in the interface.

## Connect to Claude Code

```bash
claude mcp add google-tasks -- node /ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js
```

## Connect to Cursor / Windsurf / other agents

Any agent that supports MCP (stdio transport):

```json
{
  "mcpServers": {
    "google-tasks": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js"]
    }
  }
}
```

---

## Remote deploy (Railway) + Claude custom connector

`npm start` runs the HTTP version (`src/http.js`, Streamable HTTP transport).
Credentials come from env vars instead of files.

### 1. Get a refresh token (once, on your laptop)

1. In Google Cloud: enable **Tasks API**, create an **OAuth client ID** of type **Desktop app**, save it as `.credentials.json`.
2. **OAuth consent screen → Publish app** (status "In production"). In "Testing" mode Google expires refresh tokens after 7 days.
   You'll see an "unverified app" warning on login: **Advanced → Go to … (unsafe)**. It's your own app, that's fine.
3. `npm install && npm run auth` → approve in the browser. The script prints `GOOGLE_CLIENT_ID` and `GOOGLE_REFRESH_TOKEN`.

### 2. Deploy

Railway → **New Project → Deploy from GitHub repo** → this repo. Variables:

| Variable | Value |
|----------|-------|
| `MCP_SECRET` | long random string, e.g. `openssl rand -hex 32` |
| `GOOGLE_CLIENT_ID` | from `.credentials.json` |
| `GOOGLE_CLIENT_SECRET` | from `.credentials.json` |
| `GOOGLE_REFRESH_TOKEN` | printed by `npm run auth` |

Then **Settings → Networking → Generate Domain**. Check `https://<domain>/health` → `{"ok":true}`.

### 3. Add to Claude

**Settings → Connectors → Add custom connector**, URL:

```
https://<domain>/mcp/<MCP_SECRET>
```

To try it without an agent, call a tool with `curl`:

```bash
curl "https://<domain>/mcp/<MCP_SECRET>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_task_lists"}}'
```

The secret in the path is the only protection: anyone with the URL can read and edit your tasks. Keep it private; to revoke, change `MCP_SECRET`.

---

## Telegram MCP

The `telegram/` folder deploys a Telegram MCP server as a second Railway service (Root Directory `telegram`). See [telegram/README.md](telegram/README.md).

---

## Example prompts for your agent

```
"Show all my tasks for this week"
"Create a task 'Open PR' with deadline 2026-03-05"
"Mark task X as completed"
"Move task Y to the top of the list"
```

---

## Tests

```bash
npm install
npm test
```

No Google account is needed: the tests run a small fake Google Tasks API (`test/helpers/fake-google.js`) and call it through the real `googleapis` client.

- `test/tools.test.js` calls every tool through an MCP client, including paging, dates, missing arguments and Google errors.
- `test/http.test.js` starts `src/http.js` as a real process and checks the secret, bad requests and a full MCP session.

GitHub Actions runs them on Node 18, 20, 22 and 24 for every pull request.

---

## Project structure

```
google-tasks-mcp/
├── src/
│   ├── server.js         — MCP server (tools + handlers)
│   ├── index.js          — stdio entry (local agents)
│   ├── http.js           — HTTP entry (remote deploy)
│   ├── auth.js           — OAuth2 one-time setup
│   └── tasks-api.js      — Google Tasks API wrapper
├── test/                 — tests + fake Google Tasks API
├── deploy/               — boot script for Railway without a GitHub link
├── telegram/             — Telegram MCP, a separate service
├── .github/workflows/    — CI
├── .credentials.json     — (gitignored) your OAuth credentials
├── .tokens.json          — (gitignored) access + refresh tokens
├── .gitignore
└── package.json
```

## Security

- `.credentials.json` and `.tokens.json` must **never be committed** (already in `.gitignore`)
- Tokens are refreshed automatically via the `googleapis` OAuth2 client
