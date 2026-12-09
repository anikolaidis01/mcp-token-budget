import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

/** A tool definition as an MCP server returns it from `tools/list`. */
export interface McpTool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { type: "object"; [key: string]: unknown };
  outputSchema?: { [key: string]: unknown };
  annotations?: { [key: string]: unknown };
  [key: string]: unknown;
}

export type ServerTarget =
  | { command: string; args?: string[]; cwd?: string; env?: Record<string, string> }
  | { url: string; headers?: Record<string, string> };

export interface ListToolsOptions {
  /** Abort if the server has not listed all tools within this many milliseconds. Default 30 000. */
  timeoutMs?: number;
}

export interface ServerInfo {
  name?: string;
  version?: string;
  protocolVersion?: string;
}

export interface ListToolsResult {
  server: ServerInfo;
  tools: McpTool[];
}

const MAX_PAGES = 1000;

/** Start (or connect to) an MCP server, read every page of `tools/list`, then shut it down. */
export async function listServerTools(target: ServerTarget, options: ListToolsOptions = {}): Promise<ListToolsResult> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const client = new Client({ name: "mcp-token-budget", version: "0.1.0" });
  let stderr = "";
  let transport: Transport;
  let stdio: StdioClientTransport | undefined;

  if ("url" in target) {
    // Transports are loaded on demand: each costs noticeable start-up time.
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    transport = new StreamableHTTPClientTransport(new URL(target.url), { requestInit: { headers: target.headers } });
  } else {
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    stdio = new StdioClientTransport({
      command: target.command,
      args: target.args ?? [],
      cwd: target.cwd,
      // Servers usually need the caller's environment (PATH, tokens); a CI tool measuring
      // your own server should behave like running it in your shell.
      env: { ...definedEnv(process.env), ...target.env },
      stderr: "pipe",
    });
    stdio.stderr?.on("data", (chunk: Buffer) => {
      if (stderr.length < 8_000) stderr += chunk.toString();
    });
    transport = stdio;
  }

  let pid: number | null = null;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms waiting for the server to list its tools`)), timeoutMs);
  });

  try {
    const work = (async () => {
      await client.connect(transport);
      pid = stdio?.pid ?? null;
      const tools: McpTool[] = [];
      const seen = new Set<string>();
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const res = await client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs });
        tools.push(...(res.tools as McpTool[]));
        cursor = res.nextCursor;
        if (!cursor) break;
        if (seen.has(cursor)) throw new Error(`server repeated pagination cursor ${JSON.stringify(cursor)}`);
        seen.add(cursor);
      }
      const v = client.getServerVersion();
      return { server: { name: v?.name, version: v?.version, protocolVersion: transportProtocol(transport) }, tools };
    })();
    return await Promise.race([work, timeout]);
  } catch (err) {
    const detail = stderr.trim() ? `\n--- server stderr ---\n${stderr.trim()}` : "";
    throw new Error(`${err instanceof Error ? err.message : String(err)}${detail}`);
  } finally {
    clearTimeout(timer);
    // On Windows, kill the whole tree first, while it is still intact: once the SDK has stopped
    // the direct child (e.g. cmd.exe for npx), its children can no longer be found from its PID.
    if (pid !== null && process.platform === "win32") killWindowsTree(pid);
    await client.close().catch(() => {});
  }
}

function transportProtocol(t: Transport): string | undefined {
  return (t as { protocolVersion?: string }).protocolVersion;
}

function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * The SDK stops only the direct child. On Windows, servers started through `npx` or a `.cmd`
 * wrapper run as grandchildren and would survive (and keep our stdio pipes open), so the tree
 * is killed. Only called while the PID is still alive, so a reused PID is never targeted.
 */
function killWindowsTree(pid: number): void {
  if (!isAlive(pid)) return;
  spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
