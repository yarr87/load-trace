// B2 §1, Run: snapshot current state, record data health, call the engine,
// withhold the plan if it fails basic checks.
// Shortcuts: the plan isn't written to a file (only one row per recommendation), and data
// health checks truck positions only.
import * as db from '../infra/db'
import * as rawStore from '../infra/rawStore'
import * as engine from './engine'
import { addTrace, truckLabel } from './trace'
import { minutesBetween } from '../../shared/time'

// A truck position older than this at run time counts as stale.
export const STALE_AFTER_MIN = 120

export interface Health {
  openQuarantine: number
  staleTrucks: { truckId: string; positionAt: string | null; ageMin: number | null }[]
}

export function startRun(dataset: string): string {
  const now = new Date()
  const runId = `r-${now.toISOString().slice(11, 19).replaceAll(':', '')}` // r-143205

  const snapshot = {
    runId,
    takenAt: now.toISOString(),
    trucks: db.all('SELECT * FROM trucks'),
    drivers: db.all('SELECT * FROM drivers'),
    loads: db.all('SELECT * FROM loads'),
  }
  rawStore.putSnapshot(runId, snapshot)
  const health = dataHealth(snapshot.trucks, now)

  for (const load of snapshot.loads) {
    addTrace(load.id, 'in_run', 'ok', `Run ${runId}, snapshot taken`, `snapshot:${runId}`)
  }

  const recs = engine.recommend(snapshot)
  const failures = hardRuleChecks(recs, snapshot.trucks)
  const status = failures.length > 0 ? 'withheld' : 'ok'

  db.run('INSERT INTO runs (id, dataset, model_version, created_at, health_json, status) VALUES (?, ?, ?, ?, ?, ?)',
    runId, dataset, engine.MODEL_VERSION, now.toISOString(), JSON.stringify(health), status)

  for (const r of recs) {
    db.run('INSERT INTO recommendations (run_id, load_id, truck_id, miles) VALUES (?, ?, ?, ?)', runId, r.loadId, r.truckId, r.miles)
    if (status === 'withheld') {
      addTrace(r.loadId, 'withheld', 'fail', `Plan withheld: ${failures.join('; ')}`)
    } else if (!r.truckId) {
      addTrace(r.loadId, 'recommended', 'warn', 'No available truck')
    } else {
      const stale = addTruckProblems(r.loadId, r.truckId, health)
      addTrace(r.loadId, 'recommended', stale ? 'warn' : 'ok',
        `${truckLabel(r.truckId)}, ${r.miles} mi from origin (${engine.MODEL_VERSION})`, `row:recommendations/${r.loadId}`)
    }
  }
  return runId
}

function dataHealth(trucks: any[], now: Date): Health {
  const { n } = db.one('SELECT COUNT(*) AS n FROM quarantine WHERE open = 1')!
  const staleTrucks = trucks
    .map((t) => ({
      truckId: t.id as string,
      positionAt: t.position_at as string | null,
      ageMin: t.position_at ? minutesBetween(t.position_at, now.toISOString()) : null,
    }))
    .filter((t) => t.ageMin === null || t.ageMin > STALE_AFTER_MIN)
  return { openQuarantine: n, staleTrucks }
}

// Basic / hard-rule checks. Any failure withholds the whole plan.
function hardRuleChecks(recs: engine.Recommendation[], trucks: any[]): string[] {
  const failures: string[] = []
  const seen = new Set<string>()
  for (const r of recs) {
    if (!r.truckId) continue
    if (!trucks.some((t) => t.id === r.truckId)) failures.push(`${r.loadId}: truck ${r.truckId} not in snapshot`)
    if (seen.has(r.truckId)) failures.push(`truck ${r.truckId} assigned twice`)
    seen.add(r.truckId)
  }
  return failures
}

// When a truck is used for a load (recommended or picked by the planner), copy that truck's
// data problems into the load's trace. Returns true if the truck was stale at run time.
export function addTruckProblems(loadId: string, truckId: string, health: Health): boolean {
  const stale = health.staleTrucks.find((t) => t.truckId === truckId)
  const quarantined = db.all('SELECT * FROM quarantine WHERE truck_id = ? AND open = 1', truckId)
  for (const q of quarantined) {
    const link = `raw:${q.raw_key}`
    const already = db.one('SELECT 1 FROM trace WHERE load_id = ? AND link = ?', loadId, link)
    if (!already) {
      addTrace(loadId, 'truck data', 'warn',
        `Truck ${truckLabel(truckId)}: ${q.source.toUpperCase()} record quarantined (${q.reason}). The truck keeps its last good data.`,
        link, q.created_at)
    }
  }
  return !!stale
}
