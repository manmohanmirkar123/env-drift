/** Run after compile: node out/parser.test.js */
import { parseTfvars, normalizeValue } from "./parser";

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

const sample = `
# a comment
region      = "us-east-1"
instance_count = 3
enable_backups = true
tags = {
  team = "core"
  env  = "dev"   // inline comment
}
subnets = [
  "10.0.1.0/24",
  "10.0.2.0/24",
]
name = "app" # trailing comment
`;

const vars = parseTfvars(sample);

check("parses scalar string", vars.get("region")?.value === '"us-east-1"');
check("parses number", vars.get("instance_count")?.value === "3");
check("parses bool", vars.get("enable_backups")?.value === "true");
check("parses multi-line map (normalised)", !!vars.get("tags")?.value.startsWith("{") && !!vars.get("tags")?.value.includes("team ="));
check("parses multi-line list", !!vars.get("subnets")?.value.includes("10.0.1.0/24") && !!vars.get("subnets")?.value.includes("10.0.2.0/24"));
check("strips trailing comment from scalar", vars.get("name")?.value === '"app"');
check("does not leak comment as key", !vars.has("a") && !vars.has("comment"));
check("captures key offset", (vars.get("region")?.index ?? -1) > 0);

check("normalizeValue collapses whitespace", normalizeValue("[\n  1,\n  2\n]") === "[ 1, 2 ]");

// heredoc should be consumed without breaking subsequent parsing
const hd = parseTfvars(`policy = <<EOT
line one
line two
EOT
after = "yes"`);
check("heredoc consumed, next key parsed", hd.has("policy") && hd.get("after")?.value === '"yes"');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
