/** The grids the terminal takes; a size outside them is ignored. The worker holds the same figures
 *  (`terminalWorker.ts`, which runs on its own and imports nothing). On their own, apart from `terminal.ts`, so a test that stands in for the terminal keeps them. A tall window's panel is well
 *  over 100 rows at the view's font, so the rows reach 200. */
export const CONVERSATION_GRID = { minCols: 20, maxCols: 400, minRows: 5, maxRows: 200 } as const;
/** A size the terminal takes. */
export function conversationGridFits(cols: number, rows: number): boolean {
  return Number.isInteger(cols) && Number.isInteger(rows) && cols >= CONVERSATION_GRID.minCols && cols <= CONVERSATION_GRID.maxCols
    && rows >= CONVERSATION_GRID.minRows && rows <= CONVERSATION_GRID.maxRows;
}
