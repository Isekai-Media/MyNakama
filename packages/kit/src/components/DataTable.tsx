/**
 * Measurements read across in rows and columns (a start's steps: when each began and ended, how long, what moved).
 * The first column names its row. Long rows scroll sideways inside the table, never the page. Only for numbers
 * that are compared across a row; a history of what happened is a Timeline, and a few facts are a FactList.
 */
export function DataTable({ label, caption, columns, rows }: {
  /** What the table holds, read aloud. */
  label: string;
  /** One line above the table (the run it shows), when it has one. */
  caption?: string;
  columns: readonly string[];
  /** Each row: a stable key, then one cell per column, the first naming the row. */
  rows: ReadonlyArray<{ key: string; cells: readonly string[] }>;
}) {
  return (
    <div data-kit="data-table" className="flex flex-col gap-1 min-w-0 overflow-x-auto">
      {caption && <p className="text-caption text-ink-muted">{caption}</p>}
      <table aria-label={label} className="w-full text-left text-caption text-ink">
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => <th key={c} scope="col" className="py-1 pr-4 font-medium text-ink-muted whitespace-nowrap">{c}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-line last:border-b-0">
              {r.cells.map((cell, i) => (i === 0
                ? <th key={i} scope="row" className="py-1 pr-4 font-mono font-normal text-ink-muted">{cell}</th>
                : <td key={i} className="py-1 pr-4 whitespace-nowrap tabular-nums">{cell}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
