// Small read helpers used across the server.
import * as db from './infra/db'

// The current plan's run row (one plan at a time; Load starts over).
export const latestRun = () => db.one('SELECT * FROM runs ORDER BY created_at DESC LIMIT 1')

// For one load in one run: the engine's recommendation, the planner's decision, and what we
// sent to the TMS. Any of them may be missing.
export function loadInRun(runId: string, loadId: string) {
  return {
    rec: db.one('SELECT * FROM recommendations WHERE run_id = ? AND load_id = ?', runId, loadId),
    dec: db.one('SELECT * FROM decisions WHERE run_id = ? AND load_id = ?', runId, loadId),
    send: db.one('SELECT * FROM sends WHERE run_id = ? AND load_id = ?', runId, loadId),
  }
}
