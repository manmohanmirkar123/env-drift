/** Run after compile: node out/variables.test.js */
import { parseVariables, hasTopLevelKey } from "./variables";
import { parseTfvars } from "./parser";
import { validateEnv } from "./validator";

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

const tf = `
variable "project_name" {
  description = "required"
  type        = string
}

variable "region" {
  type    = string
  default = "us-east-1"
}

# a resource block that must be skipped
resource "aws_s3_bucket" "b" {
  bucket = "x"
  default = "not a variable default"
}

variable "tags" {
  type    = map(string)
  default = {}
}
`;

const decls = parseVariables(tf);

check("finds variable names", decls.has("project_name") && decls.has("region") && decls.has("tags"));
check("ignores resource block", !decls.has("b") && !decls.has("aws_s3_bucket"));
check("project_name is required (no default)", decls.get("project_name")?.hasDefault === false);
check("region has default", decls.get("region")?.hasDefault === true);
check("tags has default (empty map)", decls.get("tags")?.hasDefault === true);
check("captures name offset", (decls.get("region")?.index ?? -1) > 0);

check("hasTopLevelKey true for default", hasTopLevelKey('type = string\n default = 1', "default"));
check("hasTopLevelKey false when nested only", !hasTopLevelKey('type = object({ default = 1 })', "default"));

// validateEnv
const env = parseTfvars(`region = "us-east-1"\nregionn = "typo"`); // 'regionn' is a typo
const v = validateEnv(env, decls);
check("flags undeclared typo key", v.undeclared.includes("regionn"));
check("does not flag declared key", !v.undeclared.includes("region"));
check("flags missing required project_name", v.missingRequired.includes("project_name"));
check("does not flag optional missing region", !v.missingRequired.includes("region"));

// empty schema -> no undeclared noise
const v2 = validateEnv(env, new Map());
check("no schema -> no undeclared flags", v2.undeclared.length === 0);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
