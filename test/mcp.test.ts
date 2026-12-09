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

test("no server process survives, even one that ignores shutdown behind a wrapper", async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "mtb-"));
  const pidfile = join(dir, "pid");
  let target: { command: string; args?: string[] };
  if (process.platform === "win32") {
    // Like `npx` on Windows: a .cmd wrapper makes the real server a grandchild.
    const wrapper = join(dir, "server.cmd");
    writeFileSync(wrapper, `@echo off\r\n"${node}" "${FIXTURE}" %*\r\n`);
    target = { command: wrapper };
  } else {
    target = { command: node, args: [FIXTURE] };
  }
  const { tools } = await listServerTools({ ...target, env: { FIXTURE_STUBBORN: "1", FIXTURE_PIDFILE: pidfile } }, { timeoutMs: 20_000 });
  assert.equal(tools.length, 3);
  const pid = Number(readFileSync(pidfile, "utf8"));
  await new Promise((r) => setTimeout(r, 500));
  assert.throws(() => process.kill(pid, 0), "server process is still running");
});
