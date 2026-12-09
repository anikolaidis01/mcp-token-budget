import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixture = fileURLToPath(new URL("./fixtures/server.mjs", import.meta.url));
const run = (args: string[], env: Record<string, string> = {}) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 });
const server = ["--", process.execPath, fixture];

test("measures a stdio server and prints a table", () => {
  const r = run(server);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /fixture-server 1\.2\.3: 3 tools, ≈[\d,]+ tokens/);
  assert.match(r.stdout, /search_issues/);
});

test("writes a baseline, then reports a diff and enforces --max-increase", () => {
  const dir = mkdtempSync(join(tmpdir(), "mtb-"));
  const baseline = join(dir, "baseline.json");
  assert.equal(run(["--out", baseline, ...server]).status, 0);
  const saved = JSON.parse(readFileSync(baseline, "utf8"));
  assert.equal(saved.format, 1);
  assert.equal(saved.tools.length, 3);

  // Same server, one tool removed from the "baseline" side: head grows.
  saved.tools = saved.tools.filter((t: { name: string }) => t.name !== "ping");
  saved.total.tokens -= 0;
  saved.total.tokens = saved.tools.reduce((s: number, t: { tokens: number }) => s + t.tokens, 0);
  writeFileSync(baseline, JSON.stringify(saved));

  const ok = run(["--baseline", baseline, "--max-increase", "1000", ...server]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /\+ ping/);

  const fail = run(["--baseline", baseline, "--max-increase", "0", "--markdown", ...server]);
  assert.equal(fail.status, 1);
  assert.match(fail.stdout, /❌ over budget/);
  assert.match(fail.stdout, /\| added \| `ping` \|/);
});

test("--max-total and --max-tool fail with exit 1", () => {
  assert.equal(run(["--max-total", "1", ...server]).status, 1);
  assert.equal(run(["--max-tool", "1", ...server]).status, 1);
  assert.equal(run(["--max-total", "100000", "--max-tool", "100000", ...server]).status, 0);
});

test("--json includes the report and violations", () => {
  const r = run(["--json", "--max-total", "1", ...server]);
  const data = JSON.parse(r.stdout);
  assert.equal(data.total.tools, 3);
  assert.equal(data.violations[0].rule, "maxTotal");
});

test("--summary appends Markdown to GITHUB_STEP_SUMMARY", () => {
  const file = join(mkdtempSync(join(tmpdir(), "mtb-")), "summary.md");
  writeFileSync(file, "");
  assert.equal(run(["--summary", ...server], { GITHUB_STEP_SUMMARY: file }).status, 0);
  assert.match(readFileSync(file, "utf8"), /### MCP token budget/);
});

test("refuses a baseline measured another way", () => {
  const dir = mkdtempSync(join(tmpdir(), "mtb-"));
  const baseline = join(dir, "b.json");
  run(["--out", baseline, "--chars-per-token", "4", ...server]);
  const r = run(["--baseline", baseline, ...server]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /cannot compare/);
});

test("usage errors exit 2", () => {
  assert.equal(run([]).status, 2);
  assert.equal(run(["--max-total", "abc", ...server]).status, 2);
  assert.equal(run(["--max-increase", "5", ...server]).status, 2);
  assert.equal(run(["--url", "http://localhost:1", ...server]).status, 2);
  assert.equal(run(["--help"]).status, 0);
});
