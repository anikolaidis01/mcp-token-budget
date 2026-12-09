import { methodLabel, sameMethod, type Report, type ToolCost } from "./measure.ts";

export interface ToolChange {
  name: string;
  base: number;
  head: number;
  delta: number;
}

export interface Comparison {
  total: { base: number; head: number; delta: number };
  added: ToolCost[];
  removed: ToolCost[];
  /** Tools present in both whose token cost changed, largest absolute change first. */
  changed: ToolChange[];
}

export class MethodMismatchError extends Error {
  constructor(base: Report, head: Report) {
    super(
      `cannot compare: baseline was measured with ${methodLabel(base.method)}, this run with ${methodLabel(head.method)}. ` +
        "Re-create the baseline with the same options.",
    );
  }
}

/** Compare two reports measured the same way. */
export function compare(base: Report, head: Report): Comparison {
  if (!sameMethod(base.method, head.method)) throw new MethodMismatchError(base, head);
  const before = new Map(base.tools.map((t) => [t.name, t]));
  const after = new Map(head.tools.map((t) => [t.name, t]));

  const added = head.tools.filter((t) => !before.has(t.name));
  const removed = base.tools.filter((t) => !after.has(t.name));
  const changed: ToolChange[] = [];
  for (const t of head.tools) {
    const b = before.get(t.name);
    if (b && b.tokens !== t.tokens) changed.push({ name: t.name, base: b.tokens, head: t.tokens, delta: t.tokens - b.tokens });
  }
  changed.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name));

  return { total: { base: base.total.tokens, head: head.total.tokens, delta: head.total.tokens - base.total.tokens }, added, removed, changed };
}

export interface Budget {
  /** Maximum total tokens for all tool definitions. */
  maxTotal?: number;
  /** Maximum tokens for any single tool. */
  maxTool?: number;
  /** Maximum increase in total tokens over the baseline. */
  maxIncrease?: number;
}

export interface Violation {
  rule: keyof Budget;
  message: string;
}

export function checkBudget(report: Report, budget: Budget, comparison?: Comparison): Violation[] {
  const out: Violation[] = [];
  if (budget.maxTotal !== undefined && report.total.tokens > budget.maxTotal) {
    out.push({ rule: "maxTotal", message: `total ${fmt(report.total.tokens)} tokens exceeds the budget of ${fmt(budget.maxTotal)}` });
  }
  if (budget.maxTool !== undefined) {
    for (const t of report.tools) {
      if (t.tokens > budget.maxTool) out.push({ rule: "maxTool", message: `tool "${t.name}" costs ${fmt(t.tokens)} tokens, over the per-tool budget of ${fmt(budget.maxTool)}` });
    }
  }
  if (budget.maxIncrease !== undefined && comparison && comparison.total.delta > budget.maxIncrease) {
    out.push({ rule: "maxIncrease", message: `total grew by ${fmt(comparison.total.delta)} tokens, more than the allowed ${fmt(budget.maxIncrease)}` });
  }
  return out;
}

export function fmt(n: number): string {
  return n.toLocaleString("en-US");
}
