// B2 §2 "Following one load": every step writes an event to one trace per load, linking to
// the raw record or database row it refers to.
import * as db from '../infra/db'
import type { TraceStatus } from '../../shared/types'

export function addTrace(
  loadId: string,
  step: string,
  status: TraceStatus,
  detail: string,
  link: string | null = null,
  at: string = new Date().toISOString(),
) {
  db.run(
    'INSERT INTO trace (load_id, step, at, status, detail, link) VALUES (?, ?, ?, ?, ?, ?)',
    loadId, step, at, status, detail, link,
  )
}

// "T2 · Ben"
export function truckLabel(truckId: string | null): string {
  if (!truckId) return '—'
  const d = db.one('SELECT name FROM drivers WHERE truck_id = ?', truckId)
  return d ? `${truckId} · ${d.name}` : truckId
}
