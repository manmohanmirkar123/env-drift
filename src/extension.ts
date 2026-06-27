import * as vscode from "vscode";
import { parseTfvars, ParsedVar } from "./parser";
import { buildMatrix, explainRow, EnvInput, Matrix, MatrixRow } from "./differ";
import { parseVariables, VariableDecl } from "./variables";
import { showMatrixPanel } from "./panel";

let diagnostics: vscode.DiagnosticCollection;
let statusBar: vscode.StatusBarItem;

interface EnvFile {
  name: string;
  uri: vscode.Uri;
  text: string;
  vars: Map<string, ParsedVar>;
}

function cfg() {
  return vscode.workspace.getConfiguration("envDrift");
}

function isEnabled(): boolean {
  return cfg().get<boolean>("enabled", true);
}

function compileRegexes(patterns: string[]): RegExp[] {
  const out: RegExp[] = [];
  for (const p of patterns) {
    try {
      out.push(new RegExp(p, "i"));
    } catch {
      /* ignore invalid user regex */
    }
  }
  return out;
}

/** Derive an environment name from a file path. */
function envNameFor(uri: vscode.Uri): string {
  const base = uri.path.split("/").pop() ?? uri.path;
  const stem = base.replace(/\.tfvars$/i, "");
  const generic = ["terraform", "variables", "default", "main", "common"];
  if (generic.includes(stem.toLowerCase())) {
    const parts = uri.path.split("/");
    return parts[parts.length - 2] ?? stem; // parent folder name
  }
  return stem;
}

async function discover(): Promise<EnvFile[]> {
  const include = cfg().get<string>("files", "**/*.tfvars");
  const exclude = cfg().get<string>("exclude", "**/.terraform/**");
  const uris = await vscode.workspace.findFiles(include, exclude || undefined, 200);

  const files: EnvFile[] = [];
  for (const uri of uris) {
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const text = Buffer.from(bytes).toString("utf8");
      files.push({ name: envNameFor(uri), uri, text, vars: parseTfvars(text) });
    } catch {
      /* unreadable file — skip */
    }
  }
  // Stable, predictable ordering by environment name.
  files.sort((a, b) => a.name.localeCompare(b.name));
  return files;
}

function dirOf(p: string): string {
  return p.slice(0, p.lastIndexOf("/"));
}

/**
 * Discover variable declarations from `.tf` files that share a root module with
 * the tfvars files — i.e. in the same directory as a tfvars file, or its parent.
 * This matches Terraform's root-module model and avoids merging unrelated roots.
 */
async function discoverVariables(tfvarsFiles: EnvFile[]): Promise<Map<string, VariableDecl>> {
  const allowed = new Set<string>();
  for (const f of tfvarsFiles) {
    const d = dirOf(f.uri.path);
    allowed.add(d);
    allowed.add(dirOf(d)); // parent
  }

  const exclude = cfg().get<string>("exclude", "**/.terraform/**");
  const uris = await vscode.workspace.findFiles("**/*.tf", exclude || undefined, 500);

  const declared = new Map<string, VariableDecl>();
  for (const uri of uris) {
    if (!allowed.has(dirOf(uri.path))) continue;
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      const text = Buffer.from(bytes).toString("utf8");
      for (const [name, decl] of parseVariables(text)) {
        const prev = declared.get(name);
        declared.set(name, prev ? { ...prev, hasDefault: prev.hasDefault || decl.hasDefault } : decl);
      }
    } catch {
      /* skip unreadable */
    }
  }
  return declared;
}

function offsetToPosition(text: string, offset: number): vscode.Position {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return new vscode.Position(line, offset - lineStart);
}

function firstLineRange(text: string): vscode.Range {
  const nl = text.indexOf("\n");
  const end = nl === -1 ? text.length : nl;
  return new vscode.Range(new vscode.Position(0, 0), new vscode.Position(0, end));
}

/** Publish drift + schema diagnostics, all driven from the matrix. */
function publishDiagnostics(files: EnvFile[], matrix: Matrix): void {
  diagnostics.clear();
  if (!isEnabled()) return;

  const issues = matrix.rows.filter((r) => r.isIssue);

  for (const file of files) {
    const list: vscode.Diagnostic[] = [];

    for (const row of issues) {
      const v = file.vars.get(row.key);

      if (row.status === "required-missing") {
        // Annotate the environments that are missing this required variable.
        if (!v && row.missingIn.includes(file.name)) {
          const d = new vscode.Diagnostic(
            firstLineRange(file.text),
            explainRow(row),
            vscode.DiagnosticSeverity.Warning
          );
          d.source = "Env Drift";
          d.code = row.status;
          list.push(d);
        }
        continue;
      }

      // For all other issue types, annotate the files that contain the key.
      if (!v) continue;
      const range = new vscode.Range(
        offsetToPosition(file.text, v.index),
        offsetToPosition(file.text, v.index + v.length)
      );
      const sev =
        row.status === "missing"
          ? vscode.DiagnosticSeverity.Information
          : vscode.DiagnosticSeverity.Warning; // undeclared, suspicious
      const d = new vscode.Diagnostic(range, explainRow(row), sev);
      d.source = "Env Drift";
      d.code = row.status;
      list.push(d);
    }

    diagnostics.set(file.uri, list);
  }
}

function updateStatusBar(matrix: Matrix | undefined): void {
  if (!isEnabled()) {
    statusBar.text = "$(git-compare) Env Drift: off";
    statusBar.tooltip = "Env Drift is disabled";
    statusBar.show();
    return;
  }
  if (!matrix || matrix.envs.length === 0) {
    statusBar.text = "$(git-compare) Env Drift";
    statusBar.tooltip = "No .tfvars environments found";
  } else if (matrix.issueCount === 0) {
    statusBar.text = "$(check) Env Drift: 0";
    statusBar.tooltip = `${matrix.envs.length} environments in sync`;
  } else {
    statusBar.text = `$(warning) Env Drift: ${matrix.issueCount}`;
    statusBar.tooltip = `${matrix.issueCount} issue(s) across ${matrix.envs.length} environments — click for matrix`;
  }
  statusBar.show();
}

let lastFiles: EnvFile[] = [];
let lastMatrix: Matrix | undefined;

async function refresh(): Promise<Matrix | undefined> {
  if (!isEnabled()) {
    diagnostics.clear();
    updateStatusBar(undefined);
    return undefined;
  }
  const files = await discover();
  const validate = cfg().get<boolean>("validateAgainstVariables", true);
  const declared = validate ? await discoverVariables(files) : undefined;
  const inputs: EnvInput[] = files.map((f) => ({ name: f.name, vars: f.vars }));
  const matrix = buildMatrix(inputs, {
    ignoreKeys: compileRegexes(cfg().get<string[]>("ignoreKeys", [])),
    suspiciousPattern: safeRegex(cfg().get<string>("suspiciousKeyPattern", "")),
    declared,
  });
  lastFiles = files;
  lastMatrix = matrix;
  publishDiagnostics(files, matrix);
  updateStatusBar(matrix);
  return matrix;
}

function safeRegex(src: string): RegExp | undefined {
  if (!src) return undefined;
  try {
    return new RegExp(src, "i");
  } catch {
    return undefined;
  }
}

async function openKeyInEnv(env: string, key: string): Promise<void> {
  const file = lastFiles.find((f) => f.name === env);
  if (!file) return;
  const v = file.vars.get(key);
  const doc = await vscode.workspace.openTextDocument(file.uri);
  const editor = await vscode.window.showTextDocument(doc);
  if (v) {
    const pos = offsetToPosition(file.text, v.index);
    editor.selection = new vscode.Selection(pos, pos.translate(0, v.length));
    editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter);
  }
}

export function activate(context: vscode.ExtensionContext): void {
  console.log("[Env Drift] activated");
  diagnostics = vscode.languages.createDiagnosticCollection("envDrift");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBar.command = "envDrift.showMatrix";
  context.subscriptions.push(diagnostics, statusBar);

  context.subscriptions.push(
    vscode.commands.registerCommand("envDrift.refresh", refresh),
    vscode.commands.registerCommand("envDrift.showMatrix", async () => {
      const matrix = lastMatrix ?? (await refresh());
      if (!matrix || matrix.envs.length === 0) {
        vscode.window.showInformationMessage(
          "Env Drift: no .tfvars environment files found in this workspace."
        );
        return;
      }
      showMatrixPanel(matrix, openKeyInEnv);
    })
  );

  // Re-run when relevant files or settings change.
  const watcher = vscode.workspace.createFileSystemWatcher("**/*.tfvars");
  context.subscriptions.push(
    watcher,
    watcher.onDidChange(() => refresh()),
    watcher.onDidCreate(() => refresh()),
    watcher.onDidDelete(() => refresh()),
    vscode.workspace.onDidSaveTextDocument((d) => {
      if (d.fileName.endsWith(".tfvars")) refresh();
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("envDrift")) refresh();
    })
  );

  refresh();
}

export function deactivate(): void {
  /* nothing to clean up */
}
