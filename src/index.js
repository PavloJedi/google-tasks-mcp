/**
 * Google Tasks MCP Server — stdio entry (Claude Desktop, Claude Code, Cursor).
 * Start: node src/index.js
 * For the remote HTTP version see src/http.js.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMcpServer } from "./server.js";

const server = createMcpServer();
const transport = new StdioServerTransport();
await server.connect(transport);
console.error("✅ google-tasks-mcp running on stdio");
