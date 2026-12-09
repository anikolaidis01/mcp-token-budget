import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { listServerTools } from "../src/mcp.ts";

export const FIXTURE = fileURLToPath(new URL("./fixtures/server.mjs", import.meta.url));
const node = process.execPath;

test("lists tools and server info over stdio", async () => {
  const { server, tools } = await listServerTools({ command: node, args: [FIXTURE] });
  assert.deepEqual(tools.map((t) => t.name), ["search_issues", "create_issue", "ping"]);
  assert.equal(server.name, "fixture-server");
  assert.equal(server.version, "1.2.3");
});

test("follows pagination cursors", async () => {
  const { tools } = await listServerTools({ command: node, args: [FIXTURE], env: { PAGE_SIZE: "1" } });
  assert.equal(tools.length, 3);
});

test("times out and reports server stderr", async () => {
  await assert.rejects(
    listServerTools({ command: node, args: [FIXTURE], env: { FIXTURE_HANG: "1" } }, { timeoutMs: 6000 }),
    (err: Error) => /timed out/.test(err.message) && /fixture-server ready/.test(err.message),
  );
});

test("fails clearly when the command does not exist", async () => {
  await assert.rejects(listServerTools({ command: "definitely-not-a-real-mcp-server-xyz" }, { timeoutMs: 5000 }));
});
