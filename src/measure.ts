import type Anthropic from "@anthropic-ai/sdk";
import type { McpTool, ServerInfo } from "./mcp.ts";

/** The tool definition an agent sends to the model: what actually occupies context. */
export interface ModelTool {
  name: string;
  description?: string;
  input_schema: { type: "object"; [key: string]: unknown };
}

export type Method =
  | { kind: "estimate"; charsPerToken: number }
  | { kind: "exact"; model: string };

export interface ToolCost {
  name: string;
  /** Characters of the tool's JSON definition. Tokenizer-independent and deterministic. */
  chars: number;
  /** Tokens: a labelled estimate, or the exact marginal count from the token-counting API. */
  tokens: number;
}

export interface Report {
  /** Report format version. */
  format: 1;
  method: Method;
  server: ServerInfo;
  /** Sum over all tool definitions. In exact mode, `tokens` also includes `sharedOverhead`. */
  total: { tools: number; chars: number; tokens: number };
  /**
   * Exact mode only: tokens the API adds once whenever any tools are present (tool-use
   * instructions) and other non-additive effects; the part of the total no single tool owns.
   */
  sharedOverhead?: number;
  /** Sorted by tokens, largest first. */
  tools: ToolCost[];
}

export const DEFAULT_CHARS_PER_TOKEN = 3.5;
export const DEFAULT_MODEL = "claude-opus-5-5";

/** Map an MCP tool to the `{name, description, input_schema}` shape Claude-based agents send. */
export function toModelTool(tool: McpTool): ModelTool {
  const out: ModelTool = { name: tool.name, input_schema: tool.inputSchema };
  if (tool.description !== undefined) out.description = tool.description;
  return out;
}

/** Offline measurement: exact characters, tokens estimated as chars / charsPerToken (rounded up). */
export function estimate(tools: McpTool[], server: ServerInfo, charsPerToken = DEFAULT_CHARS_PER_TOKEN): Report {
  if (!(charsPerToken > 0)) throw new RangeError("charsPerToken must be positive");
  const costs = tools.map((t) => {
    const chars = JSON.stringify(toModelTool(t)).length;
    return { name: t.name, chars, tokens: Math.ceil(chars / charsPerToken) };
  });
  return build({ kind: "estimate", charsPerToken }, server, costs);
}

/** Counts input tokens for a request carrying these tools. Injected so tests need no network. */
export type TokenCounter = (tools: ModelTool[]) => Promise<number>;

/**
 * A counter backed by the Claude token-counting API (free, rate-limited). The SDK is loaded
 * on first use so offline runs don't pay its start-up cost.
 */
export function anthropicCounter(model = DEFAULT_MODEL, client?: Anthropic): TokenCounter {
  let ready: Promise<Anthropic> | undefined;
  const getClient = () => (ready ??= client ? Promise.resolve(client) : import("@anthropic-ai/sdk").then((m) => new m.default()));
  return async (tools) => {
    try {
      const res = await (await getClient()).messages.countTokens({
        model,
        messages: [{ role: "user", content: "hi" }],
        ...(tools.length ? { tools: tools as Anthropic.Tool[] } : {}),
      });
      return res.input_tokens;
    } catch (err) {
      if ((err as { status?: number }).status === 400) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(
          `the token-counting API rejected a tool definition: ${message}
` +
            "MCP allows tool names and schemas the Claude API does not; agents usually rename such tools. " +
            "Use the offline estimate for this server.",
        );
      }
      throw err;
    }
  };
}

export interface ExactOptions {
  model?: string;
  counter?: TokenCounter;
  /** Parallel requests to the counter. Default 8. */
  concurrency?: number;
}

/**
 * Exact measurement with the token-counting API.
 * total = count(all tools) - count(no tools); each tool's cost is its marginal cost:
 * count(all tools) - count(all tools except this one). n + 2 requests.
 */
export async function measureExact(tools: McpTool[], server: ServerInfo, options: ExactOptions = {}): Promise<Report> {
  const model = options.model ?? DEFAULT_MODEL;
  const counter = options.counter ?? anthropicCounter(model);
  const all = tools.map(toModelTool);

  const [withAll, without] = await Promise.all([counter(all), counter([])]);
  const marginals = await mapLimit(all, options.concurrency ?? 8, async (_, i) => withAll - (await counter(all.filter((__, j) => j !== i))));

  const costs = all.map((t, i) => ({ name: t.name, chars: JSON.stringify(t).length, tokens: marginals[i]! }));
  const report = build({ kind: "exact", model }, server, costs);
  report.total.tokens = withAll - without;
  report.sharedOverhead = report.total.tokens - costs.reduce((s, c) => s + c.tokens, 0);
  return report;
}

function build(method: Method, server: ServerInfo, costs: ToolCost[]): Report {
  const sorted = [...costs].sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  return {
    format: 1,
    method,
    server: compact(server),
    total: {
      tools: costs.length,
      chars: costs.reduce((s, c) => s + c.chars, 0),
      tokens: costs.reduce((s, c) => s + c.tokens, 0),
    },
    tools: sorted,
  };
}

/** Human-readable label for a method, e.g. for table headers. */
export function methodLabel(m: Method): string {
  return m.kind === "exact" ? `exact (${m.model} token counting)` : `estimate (chars ÷ ${m.charsPerToken})`;
}

/** True when two reports' token numbers can be compared. */
export function sameMethod(a: Method, b: Method): boolean {
  return a.kind === "exact" && b.kind === "exact" ? a.model === b.model : a.kind === "estimate" && b.kind === "estimate" && a.charsPerToken === b.charsPerToken;
}

function compact(server: ServerInfo): ServerInfo {
  const out: ServerInfo = {};
  if (server.name) out.name = server.name;
  if (server.version) out.version = server.version;
  if (server.protocolVersion) out.protocolVersion = server.protocolVersion;
  return out;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return results;
}
