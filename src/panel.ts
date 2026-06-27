import * as vscode from "vscode";
import { Matrix, MatrixRow, DriftStatus } from "./differ";

let current: vscode.WebviewPanel | undefined;

const STATUS_META: Record<DriftStatus, { label: string; color: string; desc: string }> = {
  undeclared: {
    label: "Undeclared",
    color: "#b180d7",
    desc: "Set in a tfvars file but not declared in variables.tf — almost always a typo.",
  },
  "required-missing": {
    label: "Required missing",
    color: "#f14c4c",
    desc: "A required variable (no default) that isn't set in one or more environments.",
  },
  missing: {
    label: "Missing",
    color: "#e8a33d",
    desc: "Defined in some environments but absent in others.",
  },
  suspicious: {
    label: "Suspicious",
    color: "#ddb100",
    desc: "A high-risk key (security / feature flag / boolean) whose value differs across environments.",
  },
  different: {
    label: "Different",
    color: "#3794ff",
    desc: "Present everywhere but with differing values — often legitimate (sizes, names).",
  },
  same: {
    label: "Same",
    color: "#89d185",
    desc: "Identical across all environments.",
  },
  ignored: {
    label: "Ignored",
    color: "#888888",
    desc: "Expected to differ — matches an ignore pattern (e.g. region, account_id).",
  },
};

export function showMatrixPanel(
  matrix: Matrix,
  onOpen: (env: string, key: string) => void
): void {
  if (!current) {
    current = vscode.window.createWebviewPanel(
      "envDriftMatrix",
      "Env Drift — Matrix",
      vscode.ViewColumn.Active,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    current.onDidDispose(() => (current = undefined));
    current.webview.onDidReceiveMessage((msg) => {
      if (msg?.command === "open" && msg.env && msg.key) {
        onOpen(msg.env, msg.key);
      }
    });
  }
  current.webview.html = render(matrix);
  current.reveal();
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!)
  );
}

function cellHtml(row: MatrixRow, env: string): string {
  const c = row.cells[env];
  if (!c.present) {
    return `<td class="missing">—</td>`;
  }
  const val = esc(c.value ?? "");
  const short = val.length > 60 ? val.slice(0, 57) + "…" : val;
  return `<td><a href="#" data-env="${esc(env)}" data-key="${esc(row.key)}" title="${val}">${short}</a></td>`;
}

function render(matrix: Matrix): string {
  const head = matrix.envs.map((e) => `<th>${esc(e)}</th>`).join("");
  const rows = matrix.rows
    .map((row) => {
      const meta = STATUS_META[row.status];
      const cells = matrix.envs.map((e) => cellHtml(row, e)).join("");
      return `<tr>
        <td class="key">${esc(row.key)}</td>
        ${cells}
        <td><span class="badge" style="background:${meta.color}">${meta.label}</span></td>
      </tr>`;
    })
    .join("");

  const legend = (Object.keys(STATUS_META) as DriftStatus[])
    .map(
      (s) =>
        `<div class="legend-item">
          <span class="badge" style="background:${STATUS_META[s].color}">${STATUS_META[s].label}</span>
          <span class="legend-desc">${esc(STATUS_META[s].desc)}</span>
        </div>`
    )
    .join("");

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<style>
  body { font-family: var(--vscode-font-family); padding: 12px; color: var(--vscode-foreground); }
  h2 { margin: 0 0 4px; }
  .summary { color: var(--vscode-descriptionForeground); margin-bottom: 12px; }
  .legend { margin: 8px 0 16px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px 12px; }
  .legend > summary { cursor: pointer; font-weight: 600; user-select: none; }
  .legend-item { display: flex; align-items: baseline; gap: 10px; margin-top: 8px; }
  .legend-item .badge { flex: 0 0 auto; min-width: 110px; text-align: center; }
  .legend-desc { color: var(--vscode-descriptionForeground); font-size: 12px; }
  table { border-collapse: collapse; width: 100%; font-size: 13px; }
  th, td { border: 1px solid var(--vscode-panel-border); padding: 6px 10px; text-align: left; vertical-align: top; }
  th { background: var(--vscode-editor-inactiveSelectionBackground); position: sticky; top: 0; }
  td.key { font-weight: 600; white-space: nowrap; }
  td.missing { color: var(--vscode-errorForeground); text-align: center; }
  td a { color: var(--vscode-textLink-foreground); text-decoration: none; }
  td a:hover { text-decoration: underline; }
  .badge { color: #1e1e1e; border-radius: 4px; padding: 1px 8px; font-size: 11px; font-weight: 700; }
</style></head>
<body>
  <h2>Environment Drift Matrix</h2>
  <div class="summary">${matrix.envs.length} environments · ${matrix.rows.length} keys · <b>${matrix.issueCount}</b> issue(s) (missing + suspicious)</div>
  <details class="legend" open>
    <summary>Legend — what each status means</summary>
    ${legend}
  </details>
  <table>
    <thead><tr><th>Variable</th>${head}<th>Status</th></tr></thead>
    <tbody>${rows || `<tr><td colspan="${matrix.envs.length + 2}">No variables found.</td></tr>`}</tbody>
  </table>
  <script>
    const vscode = acquireVsCodeApi();
    document.addEventListener('click', (e) => {
      const a = e.target.closest('a[data-key]');
      if (a) { e.preventDefault(); vscode.postMessage({ command: 'open', env: a.dataset.env, key: a.dataset.key }); }
    });
  </script>
</body></html>`;
}
