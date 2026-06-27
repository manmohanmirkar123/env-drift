/** Run after compile: node out/differ.test.js */
import { parseTfvars } from "./parser";
import { buildMatrix, EnvInput } from "./differ";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean): void {
  if (cond) {
    passed++;
    console.log(`  ok   ${name}`);
  } else {
    failed++;
    console.error(`  FAIL ${name}`);
  }
}

const dev = parseTfvars(`
region = "us-east-1"
instance_type = "t3.small"
enable_deletion_protection = false
log_level = "debug"
`);
const prod = parseTfvars(`
region = "us-west-2"
instance_type = "t3.large"
enable_deletion_protection = true
`);

const envs: EnvInput[] = [
  { name: "dev", vars: dev },
  { name: "prod", vars: prod },
];

const matrix = buildMatrix(envs, {
  ignoreKeys: [/^region$/i],
  suspiciousPattern: /(enable|protect|delet|encrypt|public)/i,
});

const row = (k: string) => matrix.rows.find((r) => r.key === k)!;

check("region is ignored (expected to differ)", row("region").status === "ignored");
check("instance_type differs -> 'different'", row("instance_type").status === "different");
check(
  "enable_deletion_protection (bool + risky) -> 'suspicious'",
  row("enable_deletion_protection").status === "suspicious"
);
check("log_level only in dev -> 'missing'", row("log_level").status === "missing");
check("log_level missingIn includes prod", row("log_level").missingIn.includes("prod"));
check("issueCount = missing + suspicious = 2", matrix.issueCount === 2);
check("issues sorted first", matrix.rows[0].isIssue === true);
check("envs preserved", matrix.envs.join(",") === "dev,prod");

// All-same case
const a = parseTfvars(`x = 1\ny = "k"`);
const b = parseTfvars(`x = 1\ny = "k"`);
const m2 = buildMatrix([{ name: "a", vars: a }, { name: "b", vars: b }]);
check("identical envs -> 0 issues", m2.issueCount === 0);
check("identical key -> 'same'", m2.rows.every((r) => r.status === "same"));

// ── Schema-aware matrix ───────────────────────────────────────
const declared = new Map<string, { hasDefault: boolean }>([
  ["region", { hasDefault: true }],
  ["instance_type", { hasDefault: true }],
  ["db_password", { hasDefault: false }], // required, set nowhere
]);
const sd = parseTfvars(`region = "us-east-1"\ninstance_type = "t3.small"\ninstance_typ = "oops"`);
const sp = parseTfvars(`region = "us-west-2"\ninstance_type = "t3.small"`);
const ms = buildMatrix([{ name: "dev", vars: sd }, { name: "prod", vars: sp }], {
  ignoreKeys: [/^region$/i],
  declared,
});
const srow = (k: string) => ms.rows.find((r) => r.key === k)!;

check("typo key -> 'undeclared'", srow("instance_typ").status === "undeclared");
check("declared+ignored key -> 'ignored'", srow("region").status === "ignored");
check("required var set nowhere -> row added as 'required-missing'", srow("db_password")?.status === "required-missing");
check("required-missing row has empty presentIn", srow("db_password").presentIn.length === 0);
check("declared same value -> 'same'", srow("instance_type").status === "same");
check("schema issueCount = undeclared + required-missing = 2", ms.issueCount === 2);

// Without schema, the same typo reads as plain 'missing'
const mns = buildMatrix([{ name: "dev", vars: sd }, { name: "prod", vars: sp }], {
  ignoreKeys: [/^region$/i],
});
check("no schema -> typo is just 'missing'", mns.rows.find((r) => r.key === "instance_typ")!.status === "missing");

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
