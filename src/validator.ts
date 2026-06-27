/**
 * Validate environment tfvars against the declared variable schema (variables.tf).
 *
 *   - undeclared:       a key set in a tfvars file that has no matching
 *                       `variable "..." {}` declaration → almost always a typo,
 *                       and Terraform warns about it at apply time.
 *   - missingRequired:  a declared variable with NO default that is not set in
 *                       this environment → Terraform would prompt/err unless it
 *                       is supplied another way (CLI flag, TF_VAR_, auto.tfvars).
 */

import { ParsedVar } from "./parser";
import { VariableDecl } from "./variables";

export interface SchemaValidation {
  undeclared: string[];
  missingRequired: string[];
}

export function validateEnv(
  envVars: Map<string, ParsedVar>,
  declared: Map<string, VariableDecl>
): SchemaValidation {
  const undeclared: string[] = [];
  const missingRequired: string[] = [];

  // Only check for typos when we actually have a schema to compare against.
  if (declared.size > 0) {
    for (const key of envVars.keys()) {
      if (!declared.has(key)) {
        undeclared.push(key);
      }
    }
  }

  for (const [name, decl] of declared) {
    if (!decl.hasDefault && !envVars.has(name)) {
      missingRequired.push(name);
    }
  }

  undeclared.sort();
  missingRequired.sort();
  return { undeclared, missingRequired };
}
