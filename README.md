# mcp-token-budget

**A bundle-size check for MCP servers.** It measures how many tokens your server's tool definitions cost an agent before the agent does anything, shows what each pull request changes, and fails CI when the cost goes over a budget.

Every MCP tool's name, description and JSON schema is sent to the model with every request. Developers who have measured popular servers report numbers like these (third-party measurements, not verified here):

- the GitHub MCP server: about 42,000–55,000 tokens
- Playwright MCP: about 13,600 tokens across 21 tools
- several servers together: tens of thousands of tokens before the first message

Those tokens are paid on every turn and take room the agent could use for work. Server authors rarely see the number, because nothing in their workflow shows it. This tool puts it in the PR (example output; the numbers are illustrative):

```
### MCP token budget: `my-server 2.3.0`

**≈8,412 tokens** (+1,840 vs base) across 37 tool definitions · ✅ within budget

| Change  | Tool              | Tokens               |
| ------- | ----------------- | -------------------: |
| added   | `bulk_update`     | +1,210               |
| changed | `search_issues`   | +630 (1,104 → 1,734) |
```

## Install

It installs straight from GitHub and builds itself on install. It needs Node 20 or later.

```sh
npx github:anikolaidis01/mcp-token-budget -- node build/index.js
```

## Use it locally

Put your server's start command after `--`:

```sh
mcp-token-budget -- node build/index.js
mcp-token-budget -- npx -y @your-scope/your-server
mcp-token-budget --url http://localhost:3000/mcp          # Streamable HTTP
```

```
# example output
my-server 2.3.0: 37 tools, ≈8,412 tokens (29,442 chars)
method: estimate (chars ÷ 3.5)

tool              tokens   share    chars
search_issues     ≈1,734   20.6%    6,069
bulk_update       ≈1,210   14.4%    4,235
…
```

The server is started with your environment and asked for every page of `tools/list`, then shut down. No tool is ever called. On Windows the whole process tree is stopped, so servers launched through `npx` or a `.cmd` wrapper don't linger. Elsewhere the server process itself is stopped.

## Use it in CI (GitHub Action)

1. Create a baseline and commit it:

   ```sh
   npx github:anikolaidis01/mcp-token-budget --out mcp-token-budget.json -- node build/index.js
   ```

2. Add a workflow:

   ```yaml
   name: MCP token budget
   on: [pull_request]
   permissions:
     contents: read
     pull-requests: write   # for the PR comment
   jobs:
     budget:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v4
         - uses: actions/setup-node@v4
           with: { node-version: 22 }
         - run: npm ci && npm run build
         - uses: anikolaidis01/mcp-token-budget@main
           with:
             command: node build/index.js
             max-total: 15000       # all tools together
             max-tool: 2000         # any single tool
             max-increase: 1000     # per PR, vs the base branch's baseline
   ```

On a pull request, the action compares against the base branch's copy of `mcp-token-budget.json`. It writes the result to the job summary, posts or updates one PR comment, and fails if a budget is exceeded. On PRs from forks the token can't comment, so the result is in the job summary only. Update the baseline file in the same PR when an increase is intended.

| Input | Default | |
| --- | --- | --- |
| `command` / `url` | | How to start or reach the server (one of them) |
| `baseline` | `mcp-token-budget.json` | Committed baseline report |
| `max-total`, `max-tool`, `max-increase` | | Budgets in tokens |
| `exact` | `false` | Exact counting (see below); needs `ANTHROPIC_API_KEY` |
| `model` | `claude-opus-5-5` | Model for exact counting |
| `working-directory` | `.` | Where to start the server |
| `comment` | `true` | Post/update a PR comment |
| `comment-id` | `default` | Set when measuring several servers in one workflow |

Outputs: `total-tokens`, `delta`, `over-budget`.

## How it counts

Each tool is measured in the shape a Claude-based agent sends it to the model: `{name, description, input_schema}`. MCP-only fields such as `title` and `annotations` are left out.

**Offline (default).** The character count is exact and deterministic. Tokens are an **estimate**, characters ÷ 3.5, and are always shown with `≈`. Change the divisor with `--chars-per-token`. Estimates are good for spotting changes and enforcing budgets, but not for exact cost figures.

**Exact (`--exact`).** Uses Claude's [token-counting API](https://platform.claude.com/docs/en/build-with-claude/token-counting), which is free to use but rate-limited. It needs credentials: run `ant auth login`, or set `ANTHROPIC_API_KEY`.

- **Total:** tokens with all tools minus tokens with none.
- **Each tool:** its *marginal* cost, the total minus the count without that tool.
- **Shared overhead:** whatever no single tool owns, such as the tool-use instructions the API adds once when any tool is present.
- **Requests:** a server with *n* tools takes *n* + 2 requests.
- **Model:** counts are model-specific (default `claude-opus-5-5`; change it with `--model`).
- **Testing:** exact mode's arithmetic is unit-tested against a mocked counter. It hasn't yet been run against the live API in this repository's CI, because that needs a key.
- **Rejected names:** MCP allows tool names the API may reject. If that happens, the error says so; use the offline estimate for that server.

The report records how it was measured. A baseline made one way is never compared with a run made another way; the tool refuses with an error instead of showing a fake diff.

**Not measured:**
- the server's `instructions`, prompts and resources
- names a client rewrites (Claude Code, for example, prefixes tools as `mcp__server__tool`)
- savings from clients that load tool definitions lazily

## Options

```
--exact                 exact counts via the token-counting API
--model <id>            model for --exact
--chars-per-token <n>   divisor for the offline estimate (default 3.5)
--timeout <ms>          give up if tools aren't listed in time (default 30000)
--header <k:v>          HTTP header for --url (repeatable)
--baseline <file>       compare with a saved report
--max-total <n>         fail if the total exceeds n tokens
--max-tool <n>          fail if any tool exceeds n tokens
--max-increase <n>      fail if the total grew by more than n vs --baseline
--out <file>            write the JSON report
--json | --markdown     output format (default: table)
--summary               also append Markdown to $GITHUB_STEP_SUMMARY
```

Exit codes: `0` ok, `1` over budget, `2` error.

## Library

```ts
import { listServerTools, estimate, measureExact, compare, checkBudget } from "mcp-token-budget";

const { server, tools } = await listServerTools({ command: "node", args: ["build/index.js"] });
const report = estimate(tools, server);              // or: await measureExact(tools, server)
```

Install it in a project with `npm install github:anikolaidis01/mcp-token-budget`.

## Related

- [`mcp-tax`](https://www.npmjs.com/package/mcp-tax) scans the MCP servers configured on *your* machine and totals what they cost you. `mcp-token-budget` is for the people who *build* servers: one server, measured on every PR, with a budget.
- Practitioners have published one-off scripts that count `tools/list` with an OpenAI tokenizer. Those counts differ from Claude's, which is why exact mode uses the token-counting API.

## Development

Tests need Node 22.18 or later, because they run TypeScript directly:

```sh
npm install
npm test
npm run build
```

## License

MIT
