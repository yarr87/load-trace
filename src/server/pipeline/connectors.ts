// B2 §1 "How the data moves", In: connectors read the partner systems, save each payload
// raw (as received, tagged with customer, source, event time, received time), and queue it.
// Shortcut: the "partner systems" are the sample data files in sample-data/, plus one JSON
// file standing in for the customer's TMS assignments.
import fs from 'node:fs'
import * as rawStore from '../infra/rawStore'
import * as queue from '../infra/queue'
import type { Dataset, FeedItem } from '../datasets'

export function ingest(items: FeedItem[], customer: string) {
  const receivedTime = new Date().toISOString()
  for (const item of items) {
    const key = rawStore.putRaw({
      customer,
      source: item.source,
      kind: item.kind,
      eventTime: item.eventTime,
      receivedTime,
      payload: item.payload,
    })
    queue.send(key)
  }
}

// ---- The customer's TMS (fake): load assignments keyed by the TMS's own load reference ----
// Shortcut: loads that came from an EDI tender use the tender id as their TMS reference.

const TMS_FILE = 'data/partner-tms.json'
type TmsAssignments = Record<string, { truckRef: string; updatedAt: string }>

// What the customer's TMS holds right now (also shown on screen).
export function readTms(): TmsAssignments {
  return fs.existsSync(TMS_FILE) ? JSON.parse(fs.readFileSync(TMS_FILE, 'utf8')) : {}
}

function writeTms(assignments: TmsAssignments) {
  fs.writeFileSync(TMS_FILE, JSON.stringify(assignments, null, 2))
}

export function resetTms() {
  fs.rmSync(TMS_FILE, { force: true })
}

// B2 §1, Back: send-back writes our assignment to the TMS.
// Shortcut: written directly, no send-back queue or retries.
export function writeAssignmentToTms(loadRef: string, truckRef: string) {
  const tms = readTms()
  tms[loadRef] = { truckRef, updatedAt: new Date().toISOString() }
  writeTms(tms)
}

// Someone (a dispatcher) changes an assignment directly in the TMS, after we sent ours.
// Driven by a data set's tmsChangesBeforeReadBack; no sample data set uses it right now.
export function applyTmsChanges(changes: Dataset['tmsChangesBeforeReadBack']) {
  const tms = readTms()
  for (const c of changes) {
    if (!tms[c.loadRef]) continue // we haven't sent anything for that load yet
    tms[c.loadRef] = { truckRef: c.truckRef, updatedAt: new Date().toISOString() }
  }
  writeTms(tms)
}

// Read the TMS's current assignments, as payloads for ingest().
export function readTmsAssignments(): FeedItem[] {
  return Object.entries(readTms()).map(([loadRef, a]) => ({
    source: 'tms' as const,
    kind: 'assignment' as const,
    eventTime: a.updatedAt,
    payload: { loadRef, truckRef: a.truckRef },
  }))
}
