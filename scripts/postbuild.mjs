// tsc rewrites "./x.ts" to "./x.js" in emitted JS but not in .d.ts files; fix those for consumers.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const out = new URL("../dist/", import.meta.url);
for (const file of readdirSync(out).filter((f) => f.endsWith(".d.ts"))) {
  const url = new URL(file, out);
  writeFileSync(url, readFileSync(url, "utf8").replace(/(from\s+["']\.{1,2}\/[^"']+)\.ts(["'])/g, "$1.js$2"));
}
