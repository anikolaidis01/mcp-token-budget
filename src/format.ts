import { fmt, type Comparison, type Violation } from "./compare.ts";
import { methodLabel, type Report } from "./measure.ts";

const signed = (n: number) => (n > 0 ? `+${fmt(n)}` : n < 0 ? `−${fmt(-n)}` : "0");
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "–");
const est = (r: Report) => (r.method.kind === "estimate" ? "≈" : "");

/** Plain-text report for a terminal. */
export function formatText(report: Report, comparison?: Comparison, violations: Violation[] = []): string {
  const lines: string[] = [];
  const name = [report.server.name, report.server.version].filter(Boolean).join(" ") || "MCP server";
  lines.push(`${name}: ${report.total.tools} tools, ${est(report)}${fmt(report.total.tokens)} tokens (${fmt(report.total.chars)} chars)`);
  lines.push(`method: ${methodLabel(report.method)}`);
  if (report.sharedOverhead !== undefined) lines.push(`shared overhead: ${fmt(report.sharedOverhead)} tokens`);
  lines.push("");
  const width = Math.max(4, ...report.tools.map((t) => t.name.length));
  lines.push(`${"tool".padEnd(width)}  ${"tokens".padStart(8)}  ${"share".padStart(6)}  ${"chars".padStart(7)}`);
  for (const t of report.tools) {
    lines.push(`${t.name.padEnd(width)}  ${(est(report) + fmt(t.tokens)).padStart(8)}  ${pct(t.tokens, report.total.tokens).padStart(6)}  ${fmt(t.chars).padStart(7)}`);
  }
  if (comparison) {
    lines.push("", `vs baseline: ${signed(comparison.total.delta)} tokens (${fmt(comparison.total.base)} → ${fmt(comparison.total.head)})`);
    for (const t of comparison.added) lines.push(`  + ${t.name} (${fmt(t.tokens)})`);
    for (const t of comparison.removed) lines.push(`  − ${t.name} (${fmt(t.tokens)})`);
    for (const c of comparison.changed) lines.push(`  ~ ${c.name} ${signed(c.delta)}`);
  }
  if (violations.length) {
    lines.push("", "BUDGET EXCEEDED:");
    for (const v of violations) lines.push(`  ✗ ${v.message}`);
  }
  return lines.join("\n");
}

/** Markdown report for a PR comment or GitHub job summary. */
export function formatMarkdown(report: Report, comparison?: Comparison, violations: Violation[] = []): string {
  const name = [report.server.name, report.server.version].filter(Boolean).join(" ") || "MCP server";
  const status = violations.length ? "❌ over budget" : "✅ within budget";
  const delta = comparison ? ` (${signed(comparison.total.delta)} vs base)` : "";
  const out: string[] = [];
  out.push(`### MCP token budget: \`${name}\``);
  out.push("");
  out.push(`**${est(report)}${fmt(report.total.tokens)} tokens**${delta} across ${report.total.tools} tool definitions · ${status}`);
  out.push("");
  out.push(`<sub>Method: ${methodLabel(report.method)}${report.sharedOverhead !== undefined ? ` · shared overhead ${fmt(report.sharedOverhead)} tokens` : ""}</sub>`);

  if (violations.length) {
    out.push("");
    for (const v of violations) out.push(`- ❌ ${v.message}`);
  }

  if (comparison && (comparison.added.length || comparison.removed.length || comparison.changed.length)) {
    out.push("", "| Change | Tool | Tokens |", "| --- | --- | ---: |");
    for (const t of comparison.added) out.push(`| added | \`${t.name}\` | ${signed(t.tokens)} |`);
    for (const t of comparison.removed) out.push(`| removed | \`${t.name}\` | ${signed(-t.tokens)} |`);
    for (const c of comparison.changed) out.push(`| changed | \`${c.name}\` | ${signed(c.delta)} (${fmt(c.base)} → ${fmt(c.head)}) |`);
  }

  out.push("", "<details><summary>All tools</summary>", "", "| Tool | Tokens | Share |", "| --- | ---: | ---: |");
  for (const t of report.tools) out.push(`| \`${t.name}\` | ${est(report)}${fmt(t.tokens)} | ${pct(t.tokens, report.total.tokens)} |`);
  out.push("", "</details>");
  return out.join("\n") + "\n";
}
