/**
 * Cross-environment diff engine. Pure and UI-free so it can be unit tested.
 *
 * Takes the parsed variables of each environment and produces a matrix plus a
 * drift classification per key:
 *   - "same"       present everywhere with identical values
 *   - "different"  present everywhere but values differ (often legitimate)
 *   - "suspicious" present everywhere, values differ, key is high-risk → flagged
 *   - "missing"    defined in some environments but not others → flagged
 *   - "ignored"    matched an ignore pattern (expected to differ) → not flagged
 */

import { ParsedVar } from "./parser";

export type DriftStatus =
  | "undeclared"
  | "required-missing"
  | "missing"
  | "suspicious"
  | "different"
  | "same"
  | "ignored";

export interface EnvInput {
  name: string;
  vars: Map<string, ParsedVar>;
}

/** Minimal schema info needed from variables.tf. */
export interface DeclaredVar {
  hasDefault: boolean;
}

export interface MatrixCell {
  present: boolean;
  value?: string;
}

export interface MatrixRow {
  key: string;
  status: DriftStatus;
  cells: Record<string, MatrixCell>;
  presentIn: string[];
  missingIn: string[];
  /** True when status is one we surface as a problem. */
  isIssue: boolean;
}

export interface Matrix {
  envs: string[];
  rows: MatrixRow[];
  issueCount: number;
}

export interface DiffOptions {
  ignoreKeys?: RegExp[];
  suspiciousPattern?: RegExp;
  /** Declared variables from variables.tf, keyed by name. Enables schema checks. */
  declared?: ReadonlyMap<string, DeclaredVar>;
}

const STATUS_RANK: Record<DriftStatus, number> = {
  undeclared: 0,
  "required-missing": 1,
  missing: 2,
  suspicious: 3,
  different: 4,
  same: 5,
  ignored: 6,
};

const ISSUE_STATUSES: ReadonlySet<DriftStatus> = new Set<DriftStatus>([
  "undeclared",
  "required-missing",
  "missing",
  "suspicious",
]);

function isBooleanish(values: string[]): boolean {
  return values.every((v) => v === "true" || v === "false");
}

export function buildMatrix(envs: EnvInput[], opts: DiffOptions = {}): Matrix {
  const ignore = opts.ignoreKeys ?? [];
  const suspicious = opts.suspiciousPattern;
  const declared = opts.declared;
  const hasSchema = !!declared && declared.size > 0;

  const allKeys = new Set<string>();
  for (const e of envs) {
    for (const k of e.vars.keys()) allKeys.add(k);
  }

  const rows: MatrixRow[] = [];

  const makeRow = (key: string): MatrixRow => {
    const cells: Record<string, MatrixCell> = {};
    const presentIn: string[] = [];
    const missingIn: string[] = [];
    const presentValues: string[] = [];

    for (const e of envs) {
      const v = e.vars.get(key);
      if (v) {
        cells[e.name] = { present: true, value: v.value };
        presentIn.push(e.name);
        presentValues.push(v.value);
      } else {
        cells[e.name] = { present: false };
        missingIn.push(e.name);
      }
    }

    const distinct = new Set(presentValues);
    const required = declared?.get(key)?.hasDefault === false;
    let status: DriftStatus;

    if (hasSchema && !declared!.has(key)) {
      status = "undeclared"; // set somewhere but never declared → typo
    } else if (ignore.some((re) => re.test(key))) {
      status = "ignored";
    } else if (missingIn.length > 0) {
      status = required ? "required-missing" : "missing";
    } else if (distinct.size <= 1) {
      status = "same";
    } else if ((suspicious && suspicious.test(key)) || isBooleanish([...distinct])) {
      status = "suspicious";
    } else {
      status = "different";
    }

    return { key, status, cells, presentIn, missingIn, isIssue: ISSUE_STATUSES.has(status) };
  };

  for (const key of allKeys) {
    rows.push(makeRow(key));
  }

  // Surface required variables that are declared but set in NO environment —
  // they would otherwise be invisible (no env contains them).
  if (declared) {
    for (const [name, decl] of declared) {
      if (!decl.hasDefault && !allKeys.has(name)) {
        const cells: Record<string, MatrixCell> = {};
        for (const e of envs) cells[e.name] = { present: false };
        rows.push({
          key: name,
          status: "required-missing",
          cells,
          presentIn: [],
          missingIn: envs.map((e) => e.name),
          isIssue: true,
        });
      }
    }
  }

  const issueCount = rows.filter((r) => r.isIssue).length;

  rows.sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.key.localeCompare(b.key)
  );

  return { envs: envs.map((e) => e.name), rows, issueCount };
}

/** Build a one-line human explanation for a row (used in diagnostics/tooltips). */
export function explainRow(row: MatrixRow): string {
  switch (row.status) {
    case "undeclared":
      return `"${row.key}" is not declared as a variable {} in this module — possible typo. Terraform will warn about it at apply.`;
    case "required-missing":
      return row.presentIn.length === 0
        ? `Required variable "${row.key}" (no default) is not set in any environment.`
        : `Required variable "${row.key}" (no default) is missing in [${row.missingIn.join(", ")}] (set in [${row.presentIn.join(", ")}]).`;
    case "missing":
      return `"${row.key}" is defined in [${row.presentIn.join(", ")}] but missing in [${row.missingIn.join(", ")}].`;
    case "suspicious":
      return `"${row.key}" differs across environments (high-risk): ${valueList(row)}.`;
    case "different":
      return `"${row.key}" differs across environments: ${valueList(row)}.`;
    default:
      return `"${row.key}" is consistent.`;
  }
}

function valueList(row: MatrixRow): string {
  return Object.entries(row.cells)
    .filter(([, c]) => c.present)
    .map(([env, c]) => `${env}=${c.value}`)
    .join(", ");
}
