// Read-only queries that shape data for the screen.
import * as db from './infra/db'
import * as rawStore from './infra/rawStore'
import { truckLabel } from './pipeline/trace'
import { STALE_AFTER_MIN, type Health } from './pipeline/run'
import * as queue from './infra/queue'
import { readDataset } from './datasets'
import type { DatasetInfo, PipelineState, PlanRow, Problem, RecordRow, RunView } from '../shared/types'

const latestRun = () => db.one('SELECT * FROM runs ORDER BY created_at DESC LIMIT 1')
const lane = (l: any) => `${l.origin_city} → ${l.dest_city}`
const ageMin = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000)

// Index into STEPS for the progress bar.
const STEP_INDEX: Record<string, number> = { received: 0, normalized: 1, in_run: 2, recommended: 3, decided: 4, sent: 5 }

function getPipelineState(): PipelineState {
  const s = db.one('SELECT * FROM pipeline_state')
  return {
    dataset: s?.dataset ?? null,
    load: s ? { at: s.loaded_at, ...JSON.parse(s.load_json) } : null,
    queued: queue.size(),
    process: s?.processed_at ? { at: s.processed_at, ...JSON.parse(s.process_json) } : null,
  }
}

export function getRunView(): RunView {
  const pipeline = getPipelineState()
  const run = latestRun()
  const noSends = { confirmed: 0, overridden: 0, waiting: 0, notReadBack: 0 }

  // Trucks that were stale when the plan was made (from the run's data health).
  const staleTrucks: Health['staleTrucks'] = run ? JSON.parse(run.health_json).staleTrucks : []

  // Every load we know about, and how far it has got, from the moment it's created.
  const rows: PlanRow[] = db.all('SELECT * FROM loads ORDER BY id').map((load) => {
    const rec = run && db.one('SELECT * FROM recommendations WHERE run_id = ? AND load_id = ?', run.id, load.id)
    const dec = run && db.one('SELECT * FROM decisions WHERE run_id = ? AND load_id = ?', run.id, load.id)
    const send = run && db.one('SELECT * FROM sends WHERE run_id = ? AND load_id = ?', run.id, load.id)
    const warn = db.one("SELECT step FROM trace WHERE load_id = ? AND status = 'warn' AND step IN ('recommended', 'decided') ORDER BY id", load.id)
    return {
      loadId: load.id,
      lane: lane(load),
      pickupAt: load.pickup_at,
      equipment: load.equipment,
      recTruckId: rec?.truck_id ?? null,
      recTruck: rec?.truck_id ? truckLabel(rec.truck_id) : null,
      recEquipment: rec?.truck_id ? db.one('SELECT equipment FROM trucks WHERE id = ?', rec.truck_id)?.equipment ?? null : null,
      recMiles: rec?.miles ?? null,
      decision: dec?.action ?? null,
      pickTruck: dec?.pick_truck_id ? truckLabel(dec.pick_truck_id) : null,
      progress: { ...progress(run, rec, dec, send, load), warnAt: warn ? STEP_INDEX[warn.step] : null },
    }
  })
  if (!run) return { pipeline, run: null, rows, problems: getProblems(null), trucks: [], sends: noSends }

  // For the Change menu: each truck, how old its position is, and which load it's already on
  // (sent by the planner, or recommended for a load the planner hasn't decided yet).
  const now = new Date().toISOString()
  const onLoad = (truckId: string) =>
    db.one('SELECT load_id FROM decisions WHERE run_id = ? AND pick_truck_id = ?', run.id, truckId)?.load_id ??
    db.one(`SELECT r.load_id FROM recommendations r LEFT JOIN decisions d ON d.run_id = r.run_id AND d.load_id = r.load_id
            WHERE r.run_id = ? AND r.truck_id = ? AND d.load_id IS NULL`, run.id, truckId)?.load_id ?? null
  const trucks = db.all('SELECT * FROM trucks ORDER BY id').map((t) => ({
    id: t.id,
    label: truckLabel(t.id),
    equipment: t.equipment,
    positionAgeMin: t.position_at ? ageMin(t.position_at, now) : null,
    onLoad: onLoad(t.id),
  }))

  const sends = { ...noSends }
  for (const s of db.all('SELECT result FROM sends WHERE run_id = ?', run.id)) {
    if (s.result === 'sent') sends.notReadBack++
    else sends[s.result as 'confirmed' | 'overridden' | 'waiting']++
  }

  return {
    pipeline,
    run: {
      id: run.id, dataset: run.dataset, modelVersion: run.model_version, createdAt: run.created_at, status: run.status,
      staleTrucks: staleTrucks.map((t) => `${truckLabel(t.truckId)} (${t.ageMin === null ? 'no position' : `${Math.floor(t.ageMin / 60)}h ${t.ageMin % 60}m old`})`),
    },
    rows,
    problems: getProblems(run),
    trucks,
    sends,
  }
}

export function getDatasetInfo(id: string): DatasetInfo {
  const d = readDataset(id)
  const n = (kind: string) => d.records.filter((r) => r.kind === kind).length
  return {
    id: d.id,
    name: d.name,
    description: d.description,
    tryThis: d.tryThis,
    expect: d.expect,
    counts: { trucks: n('truck'), drivers: n('driver'), loads: n('load') + n('tender'), pings: n('ping'), total: d.records.length },
  }
}

function progress(run: any, rec: any, dec: any, send: any, load: any): Omit<PlanRow['progress'], 'warnAt'> {
  if (!run) return { reached: 1, end: 'current', label: 'normalized, not planned yet' }
  if (run.status === 'withheld') return { reached: 3, end: 'fail', label: 'plan withheld' }
  if (!rec?.truck_id) return { reached: 3, end: 'fail', label: 'no truck recommended' }
  if (!dec) return { reached: 3, end: 'current', label: 'waiting for planner' }
  if (dec.action === 'rejected') return { reached: 4, end: 'ok', label: 'rejected by planner, not sent' }
  if (!send || send.result === 'sent') return { reached: 5, end: 'current', label: 'sent, not read back yet' }
  if (send.result === 'waiting') return { reached: 5, end: 'waiting', label: 'sent, nothing in TMS yet' }
  if (send.result === 'confirmed') return { reached: 6, end: 'ok', label: 'confirmed in TMS' }
  return { reached: 6, end: 'overridden', label: `changed in TMS by someone else → ${truckLabel(load.tms_assigned_truck_id)}` }
}

// Loads where this truck was recommended or picked in the run.
function loadsUsingTruck(runId: string, truckId: string): string[] {
  return db.all(
    `SELECT load_id FROM recommendations WHERE run_id = ? AND truck_id = ?
     UNION SELECT load_id FROM decisions WHERE run_id = ? AND pick_truck_id = ?`,
    runId, truckId, runId, truckId,
  ).map((r) => r.load_id)
}

// Known problems. Quarantine shows up as soon as data is processed; the rest needs a plan.
function getProblems(run: any | null): Problem[] {
  const problems: Problem[] = []

  for (const q of db.all('SELECT * FROM quarantine WHERE open = 1')) {
    problems.push({
      kind: 'quarantined',
      title: `Quarantined ${q.source.toUpperCase()} record${q.truck_id ? `: truck ${truckLabel(q.truck_id)}` : ''}`,
      detail: q.reason,
      loadIds: q.load_id ? [q.load_id] : q.truck_id && run ? loadsUsingTruck(run.id, q.truck_id) : [],
      link: `raw:${q.raw_key}`,
    })
  }
  if (!run) return problems

  const health: Health = JSON.parse(run.health_json)
  for (const t of health.staleTrucks) {
    problems.push({
      kind: 'stale',
      title: `Stale position: truck ${truckLabel(t.truckId)}`,
      detail: t.ageMin === null
        ? 'No position at run time.'
        : `Last good position was ${Math.floor(t.ageMin / 60)}h ${t.ageMin % 60}m old at run time (limit ${STALE_AFTER_MIN / 60}h).`,
      loadIds: loadsUsingTruck(run.id, t.truckId),
      link: `snapshot:${run.id}`,
    })
  }
  if (run.status === 'withheld') {
    problems.push({ kind: 'withheld', title: 'Plan withheld', detail: 'The plan failed the hard-rule checks.', loadIds: [], link: null })
  }
  for (const s of db.all("SELECT s.*, l.tms_assigned_truck_id, l.tms_raw_key FROM sends s JOIN loads l ON l.id = s.load_id WHERE s.run_id = ? AND s.result IN ('overridden', 'waiting')", run.id)) {
    problems.push(s.result === 'overridden'
      ? {
          kind: 'overridden',
          title: `Overridden in TMS: load ${s.load_id}`,
          detail: `We sent ${truckLabel(s.truck_id)}; someone changed the TMS to ${truckLabel(s.tms_assigned_truck_id)}. Not retried.`,
          loadIds: [s.load_id],
          link: `raw:${s.tms_raw_key}`,
        }
      : { kind: 'waiting', title: `Not in TMS yet: load ${s.load_id}`, detail: 'Will check again on the next read.', loadIds: [s.load_id], link: null })
  }
  return problems
}

// The Incoming records tab: every raw record, in the order received, and what happened to it.
export function getRecords(): RecordRow[] {
  return rawStore.listRaw().map((key) => {
    const env = rawStore.getRaw(key)
    const p = env.payload ?? {}
    const log = db.one('SELECT * FROM record_log WHERE raw_key = ?', key)
    return {
      rawKey: key,
      source: env.source,
      kind: env.kind,
      partnerRef: p.truckRef && env.kind === 'truck' ? p.truckRef
        : p.driverRef ? `${p.driverRef} ${p.name}` : p.loadRef ?? p.tenderId ?? p.deviceId ?? '',
      eventTime: env.eventTime,
      receivedTime: env.receivedTime,
      status: log?.status ?? 'queued',
      result: log?.result ?? 'waiting in the queue',
    }
  })
}

// Open a link: a raw record, a snapshot, a database row, or a whole data set file.
const ROW_TABLES: Record<string, string> = {
  loads: 'id', trucks: 'id', drivers: 'id', quarantine: 'id', recommendations: 'load_id', decisions: 'load_id', sends: 'load_id',
}

export function getRecord(link: string): unknown {
  const [type, ref] = [link.slice(0, link.indexOf(':')), link.slice(link.indexOf(':') + 1)]
  if (type === 'dataset') return readDataset(ref)
  if (type === 'raw') return rawStore.getRaw(ref)
  if (type === 'snapshot') return rawStore.getSnapshot(ref)
  if (type === 'row') {
    const [table, id] = ref.split('/')
    const key = ROW_TABLES[table]
    if (!key) throw new Error(`Can't open table ${table}`)
    return db.one(`SELECT * FROM ${table} WHERE ${key} = ?`, id) ?? null
  }
  throw new Error(`Unknown link ${link}`)
}
