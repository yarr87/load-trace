// The three buttons: Load -> Process -> Plan. Each one runs one stage of the pipeline
// and records what it did, so the screen can show it.
import * as db from '../infra/db'
import * as rawStore from '../infra/rawStore'
import * as queue from '../infra/queue'
import * as connectors from './connectors'
import * as normalize from './normalize'
import * as plan from './plan'
import { readDataset } from '../datasets'

const state = () => db.one('SELECT * FROM pipeline_state')

// Clear everything: database, raw store, queue, fake TMS.
export function resetAll() {
  db.reset(); rawStore.reset(); queue.reset(); connectors.resetTms()
}

// ① Load: start fresh, then the connectors read the data set's partner records,
// save each one raw and put it on the queue.
export function loadData(datasetId: string) {
  const dataset = readDataset(datasetId)

  resetAll()

  connectors.ingest(dataset.records, dataset.customer)

  const bySource: Record<string, number> = {}
  for (const r of dataset.records) bySource[r.source] = (bySource[r.source] ?? 0) + 1
  db.run('INSERT INTO pipeline_state (dataset, loaded_at, load_json) VALUES (?, ?, ?)',
    datasetId, new Date().toISOString(), JSON.stringify({ total: dataset.records.length, bySource }))
}

// ② Process: the normalizer takes everything off the queue: validate, match ids,
// update current state, or quarantine.
export function processData() {
  const s = state()
  if (!s) throw new Error('Load a data set first')
  if (s.processed_at) throw new Error('Already processed. Press Load to start again.')

  normalize.processQueue()

  const count = (table: string) => db.one(`SELECT COUNT(*) AS n FROM ${table}`)!.n as number
  const total = JSON.parse(s.load_json).total
  const quarantined = count('quarantine')
  db.run('UPDATE pipeline_state SET processed_at = ?, process_json = ?', new Date().toISOString(), JSON.stringify({
    accepted: total - quarantined,
    quarantined,
    trucks: count('trucks'),
    drivers: count('drivers'),
    loads: count('loads'),
  }))
}

// ③ Plan: snapshot, data health, engine, hard-rule checks.
export function makePlan() {
  const s = state()
  if (!s?.processed_at) throw new Error('Process the data first')
  if (db.one('SELECT 1 FROM runs')) throw new Error('Already planned. Press Load to start again.')
  plan.startRun(s.dataset)
}
