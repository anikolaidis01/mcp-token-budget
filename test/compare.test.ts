import { test } from "node:test";
import assert from "node:assert/strict";
import { compare, checkBudget, MethodMismatchError } from "../src/compare.ts";
import { formatMarkdown, formatText } from "../src/format.ts";
import type { Report } from "../src/measure.ts";

const report = (tools: [string, number][], method: Report["method"] = { kind: "estimate", charsPerToken: 3.5 }): Report => ({
  format: 1,
  method,
  server: { name: "srv", version: "1.0.0" },
  total: { tools: tools.length, chars: tools.reduce((s, [, n]) => s + n * 4, 0), tokens: tools.reduce((s, [, n]) => s + n, 0) },
  tools: tools.map(([name, tokens]) => ({ name, tokens, chars: tokens * 4 })).sort((a, b) => b.tokens - a.tokens),
});

const base = report([["a", 100], ["b", 50], ["gone", 30]]);
const head = report([["a", 140], ["b", 50], ["new", 20]]);

test("compare finds added, removed and changed tools", () => {
  const c = compare(base, head);
  assert.deepEqual(c.total, { base: 180, head: 210, delta: 30 });
  assert.deepEqual(c.added.map((t) => t.name), ["new"]);
  assert.deepEqual(c.removed.map((t) => t.name), ["gone"]);
  assert.deepEqual(c.changed, [{ name: "a", base: 100, head: 140, delta: 40 }]);
});

test("compare refuses reports measured differently", () => {
  assert.throws(() => compare(base, report([["a", 1]], { kind: "exact", model: "m" })), MethodMismatchError);
  assert.throws(() => compare(base, report([["a", 1]], { kind: "estimate", charsPerToken: 4 })), MethodMismatchError);
});

test("budget rules", () => {
  const c = compare(base, head);
  assert.deepEqual(checkBudget(head, { maxTotal: 1000, maxTool: 1000, maxIncrease: 100 }, c), []);
  const v = checkBudget(head, { maxTotal: 200, maxTool: 120, maxIncrease: 10 }, c);
  assert.deepEqual(v.map((x) => x.rule), ["maxTotal", "maxTool", "maxIncrease"]);
  assert.match(v[1]!.message, /"a" costs 140/);
  assert.deepEqual(checkBudget(head, { maxIncrease: 10 }), [], "maxIncrease needs a baseline");
});

test("text output marks estimates and lists changes and violations", () => {
  const c = compare(base, head);
  const text = formatText(head, c, checkBudget(head, { maxTotal: 200 }));
  assert.match(text, /srv 1\.0\.0: 3 tools, ≈210 tokens/);
  assert.match(text, /estimate \(chars ÷ 3\.5\)/);
  assert.match(text, /\+30 tokens/);
  assert.match(text, /\+ new/);
  assert.match(text, /− gone/);
  assert.match(text, /BUDGET EXCEEDED/);
});

test("markdown output for PR comments", () => {
  const md = formatMarkdown(head, compare(base, head));
  assert.match(md, /### MCP token budget: `srv 1\.0\.0`/);
  assert.match(md, /\*\*≈210 tokens\*\* \(\+30 vs base\)/);
  assert.match(md, /✅ within budget/);
  assert.match(md, /\| added \| `new` \| \+20 \|/);
  assert.match(md, /\| removed \| `gone` \| −30 \|/);
  assert.match(md, /\| changed \| `a` \| \+40 \(100 → 140\) \|/);
  const exact = formatMarkdown(report([["a", 5]], { kind: "exact", model: "claude-opus-5-5" }));
  assert.match(exact, /\*\*5 tokens\*\*/);
  assert.doesNotMatch(exact, /≈/);
});
