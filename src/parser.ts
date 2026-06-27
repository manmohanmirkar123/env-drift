/**
 * Minimal, dependency-free parser for Terraform `.tfvars` files.
 *
 * tfvars is a restricted subset of HCL: top-level `key = value` assignments
 * where the value is a string, number, bool, list, object, or heredoc. We
 * don't need a full HCL parser — we just extract each top-level assignment and
 * the raw text of its value (normalised for comparison), plus the byte offset
 * of the key so the extension can map findings back to a position.
 */

export interface ParsedVar {
  key: string;
  /** Whitespace-normalised value text, used for cross-environment comparison. */
  value: string;
  /** Absolute offset of the key in the source (for diagnostics). */
  index: number;
  /** Length of the key identifier. */
  length: number;
}

const ID_START = /[A-Za-z_]/;
const ID_CHAR = /[A-Za-z0-9_-]/;

export function parseTfvars(text: string): Map<string, ParsedVar> {
  const out = new Map<string, ParsedVar>();
  const n = text.length;
  let i = 0;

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

  const skipInlineSpace = (): void => {
    while (i < n && (text[i] === " " || text[i] === "\t")) i++;
  };

  const readString = (): void => {
    i++; // opening quote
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

  const readBracketed = (open: string, close: string): void => {
    let depth = 0;
    while (i < n) {
      const ch = text[i];
      if (ch === '"') {
        readString();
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
      if (ch === open) {
        depth++;
      } else if (ch === close) {
        depth--;
        if (depth === 0) {
          i++;
          return;
        }
      }
      i++;
    }
  };

  const readHeredoc = (): void => {
    i += 2; // <<
    if (text[i] === "-") i++;
    const tagStart = i;
    while (i < n && /[A-Za-z0-9_]/.test(text[i])) i++;
    const tag = text.slice(tagStart, i);
    while (i < n && text[i] !== "\n") i++; // rest of opening line
    while (i < n) {
      if (text[i] === "\n") {
        i++;
        const lineStart = i;
        while (i < n && text[i] !== "\n") i++;
        if (text.slice(lineStart, i).trim() === tag) {
          return;
        }
      } else {
        i++;
      }
    }
  };

  const readValue = (): void => {
    const c = text[i];
    if (c === '"') {
      readString();
    } else if (c === "[") {
      readBracketed("[", "]");
    } else if (c === "{") {
      readBracketed("{", "}");
    } else if (c === "<" && text[i + 1] === "<") {
      readHeredoc();
    } else {
      // scalar: read to end of line or start of a comment
      while (i < n && text[i] !== "\n") {
        if (text[i] === "#" || (text[i] === "/" && text[i + 1] === "/")) break;
        i++;
      }
    }
  };

  while (i < n) {
    skipTrivia();
    if (i >= n) break;

    if (!ID_START.test(text[i])) {
      i++;
      continue;
    }

    const keyStart = i;
    while (i < n && ID_CHAR.test(text[i])) i++;
    const key = text.slice(keyStart, i);

    skipInlineSpace();
    if (text[i] !== "=") {
      // Not an assignment (e.g. a block). Skip the rest of the line.
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    i++; // consume '='
    skipInlineSpace();

    const valStart = i;
    readValue();
    const raw = text.slice(valStart, i).trim();

    out.set(key, {
      key,
      value: normalizeValue(raw),
      index: keyStart,
      length: key.length,
    });
  }

  return out;
}

/** Collapse whitespace so formatting differences don't read as drift. */
export function normalizeValue(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Compute a 1-based line/column for an offset (handy for tests/CLIs). */
export function offsetToLineCol(text: string, offset: number): { line: number; col: number } {
  let line = 1;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, col: offset - lineStart + 1 };
}
