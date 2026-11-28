// B2 §1, Back: the planner's decision, send-back to the TMS, and reconciling on the next read
// (confirmed / overridden / waiting).
// Shortcuts: no optional reason on the decision, no send-back queue or retries, no
// "not confirmed within N minutes" alert.
import * as db from '../infra/db'
import * as connectors from './connectors'
import * as normalize from './normalize'
import { addTruckProblems, type Health } from './plan'
import { addTrace, truckLabel } from './trace'
import { readDataset } from '../datasets'
import { latestRun, loadInRun } from '../lookups'
import { fmtAge } from '../../shared/time'

export type Action = 'accepted' | 'changed' | 'rejected'

export function decide(loadId: string, action: Action, pickTruckId?: string) {
  const run = latestRun()
  if (!run || run.status !== 'ok') throw new Error('No plan to decide on')
  const { rec, dec } = loadInRun(run.id, loadId)
  if (!rec) throw new Error(`No load ${loadId} in this plan`)
  if (dec) throw new Error(`${loadId} already decided`)

  const pick = action === 'accepted' ? rec.truck_id : action === 'changed' ? pickTruckId : null
  if (action !== 'rejected' && !pick) throw new Error('No truck to send')
  if (pick && !db.one('SELECT 1 FROM trucks WHERE id = ?', pick)) throw new Error(`No truck ${pick}`)
  if (action === 'changed' && pick === rec.truck_id) {
    throw new Error(`${truckLabel(pick)} is already the recommendation. Use Accept.`)
  }
  const taken = pick && db.one('SELECT load_id FROM decisions WHERE run_id = ? AND pick_truck_id = ?', run.id, pick)
  if (taken) throw new Error(`${truckLabel(pick)} is already sent on ${taken.load_id}`)

  // The decision and its send-back are saved together: all or nothing.
  db.transaction(() => {
    db.run('INSERT INTO decisions (run_id, load_id, action, pick_truck_id, decided_at) VALUES (?, ?, ?, ?, ?)',
      run.id, loadId, action, pick ?? null, new Date().toISOString())

    let detail =
      action === 'accepted' ? `Accepted ${truckLabel(pick)}`
      : action === 'changed' ? `Changed to ${truckLabel(pick)} (engine picked ${truckLabel(rec.truck_id)})`
      : `Rejected ${truckLabel(rec.truck_id)}`

    // Was the planner's pick stale in the snapshot the engine saw?
    const health: Health = JSON.parse(run.health_json)
    const stale = pick ? addTruckProblems(loadId, pick, health) : false
    if (stale) {
      const age = health.staleTrucks.find((t) => t.truckId === pick)!.ageMin
      detail += `. ${pick}'s position was ${fmtAge(age)} old in the snapshot`
    }
    addTrace(loadId, 'decided', stale ? 'warn' : 'ok', detail, `row:decisions/${loadId}`)

    if (pick) sendToTms(run.id, loadId, pick)
  })
}

function sendToTms(runId: string, loadId: string, truckId: string) {
  const load = db.one('SELECT * FROM loads WHERE id = ?', loadId)!
  const truck = db.one('SELECT * FROM trucks WHERE id = ?', truckId)!
  db.run('INSERT INTO sends (run_id, load_id, truck_id, sent_at, result) VALUES (?, ?, ?, ?, ?)',
    runId, loadId, truckId, new Date().toISOString(), 'sent')
  addTrace(loadId, 'sent', 'ok', `Wrote ${truckLabel(truckId)} to the TMS`, `row:sends/${loadId}`)
  // Last, so that if writing to the TMS fails, the database changes above are rolled back.
  connectors.writeAssignmentToTms(load.tms_load_id ?? load.edi_tender_id, truck.tms_truck_id)
}

// "Read back from TMS": the next read of the TMS decides confirmed / overridden / waiting.
export function readBackFromTms() {
  const run = latestRun()
  if (!run) return
  const dataset = readDataset(run.dataset)
  connectors.applyTmsChanges(dataset.tmsChangesBeforeReadBack) // a dispatcher's edit, if the data set has one

  connectors.ingest(connectors.readTmsAssignments(), dataset.customer)
  normalize.processQueue()

  const pending = db.all("SELECT * FROM sends WHERE run_id = ? AND result IN ('sent', 'waiting')", run.id)
  for (const s of pending) {
    const load = db.one('SELECT * FROM loads WHERE id = ?', s.load_id)!
    const link = load.tms_raw_key ? `raw:${load.tms_raw_key}` : null
    let result: string
    if (!load.tms_assigned_truck_id) {
      // Nothing there yet: check again on the next read. (Can't happen with the fake TMS,
      // whose writes always succeed.)
      result = 'waiting'
      if (s.result !== 'waiting') addTrace(s.load_id, 'waiting', 'pending', 'Nothing in the TMS yet. Will check on the next read.')
    } else if (load.tms_assigned_truck_id === s.truck_id) {
      result = 'confirmed'
      addTrace(s.load_id, 'confirmed', 'ok', `TMS shows ${truckLabel(s.truck_id)}`, link)
    } else {
      // Someone changed it in the TMS. Not our failure: don't write, mark it overridden
      // and tell the planner. Never overwrite a human; don't retry.
      result = 'overridden'
      addTrace(s.load_id, 'overridden', 'warn',
        `TMS shows ${truckLabel(load.tms_assigned_truck_id)}; we sent ${truckLabel(s.truck_id)}. Changed in the TMS by someone else. Not retried, not overwritten.`,
        link)
    }
    db.run('UPDATE sends SET result = ?, checked_at = ? WHERE run_id = ? AND load_id = ?',
      result, new Date().toISOString(), run.id, s.load_id)
  }
}
