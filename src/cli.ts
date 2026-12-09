#!/usr/bin/env node
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkBudget, compare, type Budget, type Comparison } from "./compare.ts";
import { formatMarkdown, formatText } from "./format.ts";
import { listServerTools, type ServerTarget } from "./mcp.ts";
import { DEFAULT_CHARS_PER_TOKEN, DEFAULT_MODEL, estimate, measureExact, type Report } from "./measure.ts";

const HELP = `mcp-token-budget — how many tokens do an MCP server's tool definitions cost?

Usage:
  mcp-token-budget [options] -- <command> [args...]   measure a stdio server
  mcp-token-budget [options] --url <url>              measure a Streamable HTTP server

Measurement:
  --exact                 Count with the Claude token-counting API (free; needs
                          ANTHROPIC_API_KEY or \`ant auth login\`). Default: offline estimate.
  --model <id>            Model for --exact (default ${DEFAULT_MODEL})
  --chars-per-token <n>   Divisor for the offline estimate (default ${DEFAULT_CHARS_PER_TOKEN})
  --timeout <ms>          Give up if tools are not listed in time (default 30000)
  --header <k:v>          HTTP header for --url (repeatable)

Baseline and budgets:
  --baseline <file>       Compare with a report saved earlier with --out
  --max-total <n>         Fail if all tool definitions together exceed n tokens
  --max-tool <n>          Fail if any single tool exceeds n tokens
  --max-increase <n>      Fail if the total grew by more than n tokens vs --baseline

Output:
  --out <file>            Write the JSON report (commit it as your baseline)
  --json                  Print the JSON report instead of the table
  --markdown              Print Markdown (PR comment / job summary)
  --summary               Also append Markdown to $GITHUB_STEP_SUMMARY when set

Exit codes: 0 ok · 1 budget exceeded · 2 error
`;

async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const server = dash === -1 ? [] : argv.slice(dash + 1);

  const { values } = parseArgs({
    args: own,
    allowPositionals: false,
    options: {
      exact: { type: "boolean", default: false },
      model: { type: "string" },
      "chars-per-token": { type: "string" },
      timeout: { type: "string" },
      url: { type: "string" },
      header: { type: "string", multiple: true },
      baseline: { type: "string" },
      "max-total": { type: "string" },
      "max-tool": { type: "string" },
      "max-increase": { type: "string" },
      out: { type: "string" },
      json: { type: "boolean", default: false },
      markdown: { type: "boolean", default: false },
      summary: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) return process.stdout.write(HELP), 0;

  let target: ServerTarget;
  if (values.url) {
    if (server.length) throw new UsageError("give either --url or a command after --, not both");
    target = { url: values.url, headers: parseHeaders(values.header ?? []) };
  } else {
    const [command, ...args] = server;
    if (!command) throw new UsageError("missing server command: put it after --, e.g. -- node build/index.js");
    target = { command, args };
  }

  const budget: Budget = {
    maxTotal: num(values["max-total"], "--max-total"),
    maxTool: num(values["max-tool"], "--max-tool"),
    maxIncrease: num(values["max-increase"], "--max-increase"),
  };
  if (budget.maxIncrease !== undefined && !values.baseline) throw new UsageError("--max-increase needs --baseline");

  const listed = await listServerTools(target, { timeoutMs: num(values.timeout, "--timeout") });
  const report: Report = values.exact
    ? await measureExact(listed.tools, listed.server, { model: values.model })
    : estimate(listed.tools, listed.server, num(values["chars-per-token"], "--chars-per-token", true) ?? DEFAULT_CHARS_PER_TOKEN);

  let comparison: Comparison | undefined;
  if (values.baseline) comparison = compare(readReport(values.baseline), report);
  const violations = checkBudget(report, budget, comparison);

  if (values.out) writeFileSync(values.out, JSON.stringify(report, null, 2) + "\n");
  const markdown = formatMarkdown(report, comparison, violations);
  if (values.summary && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + "\n");

  if (values.json) process.stdout.write(JSON.stringify({ ...report, comparison, violations }, null, 2) + "\n");
  else if (values.markdown) process.stdout.write(markdown);
  else process.stdout.write(formatText(report, comparison, violations) + "\n");

  return violations.length ? 1 : 0;
}

function readReport(path: string): Report {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`cannot read baseline ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  const r = data as Partial<Report>;
  if (r?.format !== 1 || !Array.isArray(r.tools) || !r.method || !r.total) throw new Error(`${path} is not an mcp-token-budget report`);
  return r as Report;
}

function parseHeaders(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of list) {
    const i = h.indexOf(":");
    if (i < 1) throw new UsageError(`bad --header ${JSON.stringify(h)}, expected name:value`);
    out[h.slice(0, i).trim()] = h.slice(i + 1).trim();
  }
  return out;
}

function num(value: string | undefined, flag: string, allowFraction = false): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (!allowFraction && !Number.isInteger(n)) || (allowFraction && n === 0)) {
    throw new UsageError(`${flag} must be a ${allowFraction ? "positive number" : "non-negative integer"}`);
  }
  return n;
}

class UsageError extends Error {}

main(process.argv.slice(2)).then(
  (code) => (process.exitCode = code),
  (err: unknown) => {
    let message = err instanceof Error ? err.message : String(err);
    if ((err as { status?: number })?.status === 401 || /authentication method|api.?key|x-api-key/i.test(message)) {
      message += "\n--exact needs Claude API credentials: run `ant auth login`, or set ANTHROPIC_API_KEY.";
    }
    process.stderr.write(`mcp-token-budget: ${message}\n`);
    if (err instanceof UsageError) process.stderr.write(`\n${HELP}`);
    process.exitCode = 2;
  },
);
