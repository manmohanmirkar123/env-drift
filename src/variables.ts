/**
 * Parser for Terraform `variable "name" { ... }` declarations in `.tf` files.
 *
 * We only need three things per variable:
 *   - its name,
 *   - whether it declares a `default` (i.e. is it optional vs. required),
 *   - the offset of the name (for future navigation).
 *
 * Like the tfvars parser this is a pragmatic, dependency-free scanner that is
 * string- and comment-aware; it skips any other blocks (resource, locals, …).
 */

export interface VariableDecl {
  name: string;
  hasDefault: boolean;
  index: number;
  length: number;
}

const ID_START = /[A-Za-z_]/;
const ID_CHAR = /[A-Za-z0-9_]/;

export function parseVariables(text: string): Map<string, VariableDecl> {
  const out = new Map<string, VariableDecl>();
  const n = text.length;
  let i = 0;

  const skipString = (): void => {
    i++;
    while (i < n) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === '"') {
        i++;
        return;
      }
      i++;
    }
  };

  const skipTrivia = (): void => {
    while (i < n) {
      const c = text[i];
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        i++;
      } else if (c === "#") {
        while (i < n && text[i] !== "\n") i++;
      } else if (c === "/" && text[i + 1] === "/") {
        while (i < n && text[i] !== "\n") i++;
      } else if (c === "/" && text[i + 1] === "*") {
        i += 2;
        while (i < n && !(text[i] === "*" && text[i + 1] === "/")) i++;
        i += 2;
      } else {
        break;
      }
    }
  };

  /** Read a `{ ... }` block body (assumes current char is `{`). Returns body text. */
  const readBlockBody = (): string => {
    const start = i + 1;
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      if (ch === '"') {
        skipString();
        continue;
      }
      if (ch === "#") {
        while (i < n && text[i] !== "\n") i++;
        continue;
      }
      if (ch === "/" && text[i + 1] === "/") {
        while (i < n && text[i] !== "\n") i++;
        continue;
      }
      if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) {
          const body = text.slice(start, i);
          i++;
          return body;
        }
      }
      i++;
    }
    return text.slice(start, i);
  };

  while (i < n) {
    skipTrivia();
    if (i >= n) break;

    if (!ID_START.test(text[i])) {
      if (text[i] === '"') {
        skipString();
      } else {
        i++;
      }
      continue;
    }

    const kwStart = i;
    while (i < n && ID_CHAR.test(text[i])) i++;
    const kw = text.slice(kwStart, i);

    if (kw !== "variable") {
      continue; // some other identifier/keyword
    }

    skipTrivia();
    if (text[i] !== '"') continue;
    const nameStart = i + 1;
    skipString();
    const name = text.slice(nameStart, i - 1);

    skipTrivia();
    if (text[i] !== "{") continue;
    const body = readBlockBody();

    out.set(name, {
      name,
      hasDefault: hasTopLevelKey(body, "default"),
      index: nameStart,
      length: name.length,
    });
  }

  return out;
}

/** True if `key` appears as a top-level assignment/block inside a block body. */
export function hasTopLevelKey(body: string, key: string): boolean {
  const n = body.length;
  let i = 0;
  let depth = 0;
  while (i < n) {
    const c = body[i];
    if (c === '"') {
      i++;
      while (i < n) {
        if (body[i] === "\\") {
          i += 2;
          continue;
        }
        if (body[i] === '"') break;
        i++;
      }
      i++;
      continue;
    }
    if (c === "#" || (c === "/" && body[i + 1] === "/")) {
      while (i < n && body[i] !== "\n") i++;
      continue;
    }
    if (c === "{" || c === "[" || c === "(") {
      depth++;
      i++;
      continue;
    }
    if (c === "}" || c === "]" || c === ")") {
      depth--;
      i++;
      continue;
    }
    if (depth === 0 && ID_START.test(c)) {
      const s = i;
      while (i < n && ID_CHAR.test(body[i])) i++;
      if (body.slice(s, i) === key) {
        let j = i;
        while (j < n && (body[j] === " " || body[j] === "\t")) j++;
        if (body[j] === "=" || body[j] === "{") return true;
      }
      continue;
    }
    i++;
  }
  return false;
}
