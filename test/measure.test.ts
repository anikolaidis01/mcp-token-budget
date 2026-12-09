import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { estimate, measureExact, toModelTool, sameMethod, type ModelTool } from "../src/measure.ts";
import type { McpTool } from "../src/mcp.ts";

const tools = JSON.parse(readFileSync(new URL("./fixtures/tools.json", import.meta.url), "utf8")) as McpTool[];
const server = { name: "fixture-server", version: "1.2.3" };

test("maps MCP tools to the model tool shape, dropping title/annotations", () => {
  const t = toModelTool(tools[0]!);
  assert.deepEqual(Object.keys(t).sort(), ["description", "input_schema", "name"]);
  assert.equal("annotations" in t, false);
  assert.deepEqual(Object.keys(toModelTool({ name: "x", inputSchema: { type: "object" } })).sort(), ["input_schema", "name"]);
});

test("estimate: exact chars, tokens = ceil(chars / divisor), sorted largest first", () => {
  const r = estimate(tools, server, 4);
  assert.deepEqual(r.method, { kind: "estimate", charsPerToken: 4 });
  assert.equal(r.total.tools, 3);
  for (const t of r.tools) assert.equal(t.tokens, Math.ceil(t.chars / 4));
  assert.equal(r.total.chars, r.tools.reduce((s, t) => s + t.chars, 0));
  assert.equal(r.tools[0]!.name, "search_issues");
  assert.equal(r.tools.at(-1)!.name, "ping");
  assert.throws(() => estimate(tools, server, 0), RangeError);
});

test("exact: total is with-tools minus no-tools; per-tool is marginal; overhead is the rest", async () => {
  // Fake tokenizer: 300 fixed tokens whenever any tool is present, plus 1 token per 5 chars.
  const calls: number[] = [];
  const counter = async (ts: ModelTool[]) => {
    calls.push(ts.length);
    const base = 10;
    if (!ts.length) return base;
    return base + 300 + ts.reduce((s, t) => s + Math.ceil(JSON.stringify(t).length / 5), 0);
  };
  const r = await measureExact(tools, server, { counter, model: "test-model", concurrency: 2 });
  assert.deepEqual(r.method, { kind: "exact", model: "test-model" });
  const perTool = tools.map((t) => Math.ceil(JSON.stringify(toModelTool(t)).length / 5));
  assert.equal(r.total.tokens, 300 + perTool.reduce((a, b) => a + b, 0));
  assert.equal(r.sharedOverhead, 300);
  assert.deepEqual(r.tools.map((t) => t.tokens).sort((a, b) => a - b), [...perTool].sort((a, b) => a - b));
  assert.equal(calls.length, tools.length + 2);
});

test("exact with a single tool attributes the fixed overhead to sharedOverhead", async () => {
  const counter = async (ts: ModelTool[]) => (ts.length ? 500 : 10);
  const r = await measureExact([tools[2]!], server, { counter });
  assert.equal(r.total.tokens, 490);
  assert.equal(r.tools[0]!.tokens, 490);
  assert.equal(r.sharedOverhead, 0);
});

test("sameMethod compares kind and its parameter", () => {
  assert.ok(sameMethod({ kind: "estimate", charsPerToken: 3.5 }, { kind: "estimate", charsPerToken: 3.5 }));
  assert.ok(!sameMethod({ kind: "estimate", charsPerToken: 3.5 }, { kind: "estimate", charsPerToken: 4 }));
  assert.ok(!sameMethod({ kind: "estimate", charsPerToken: 3.5 }, { kind: "exact", model: "m" }));
  assert.ok(!sameMethod({ kind: "exact", model: "a" }, { kind: "exact", model: "b" }));
});
