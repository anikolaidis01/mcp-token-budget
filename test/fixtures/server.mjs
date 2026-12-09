// Test MCP server built on the official SDK. Serves the tools in the JSON file named by
// FIXTURE_TOOLS (default: tools.json next to this file), PAGE_SIZE per tools/list page.
// FIXTURE_HANG=1 makes it never answer tools/list (for timeout tests).
import { readFileSync, writeFileSync } from "node:fs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";

const file = process.env.FIXTURE_TOOLS ?? new URL("./tools.json", import.meta.url);
const tools = JSON.parse(readFileSync(file, "utf8"));
const pageSize = Number(process.env.PAGE_SIZE ?? tools.length) || tools.length;

const server = new Server({ name: "fixture-server", version: "1.2.3" }, { capabilities: { tools: {} } });

server.setRequestHandler(ListToolsRequestSchema, async (request) => {
  if (process.env.FIXTURE_HANG) await new Promise(() => {});
  const start = Number(request.params?.cursor ?? 0);
  const page = tools.slice(start, start + pageSize);
  const next = start + pageSize;
  return next < tools.length ? { tools: page, nextCursor: String(next) } : { tools: page };
});

// FIXTURE_STUBBORN=1: ignore stdin closing and SIGTERM, like a misbehaving server.
if (process.env.FIXTURE_PIDFILE) writeFileSync(process.env.FIXTURE_PIDFILE, String(process.pid));
if (process.env.FIXTURE_STUBBORN) {
  setInterval(() => {}, 1000);
  process.on("SIGTERM", () => {});
}

process.stderr.write("fixture-server ready\n");
await server.connect(new StdioServerTransport());
