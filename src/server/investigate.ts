// The diagnosis from the design, for one load:
//   1. Open the load's trace.
//   2. Check the data the engine saw: the load, the engine's truck and driver, and the
//      planner's pick. Was it fresh in the snapshot? Is current data different?
//      Where did each piece come from (which raw record)?
//   3. Input wrong -> points to the connector and the raw record.
//      Input right -> re-run the same model version on the saved snapshot.
// Plus the output side: what we sent, and what the TMS read-back showed.
import * as db from './infra/db'
import * as rawStore from './infra/rawStore'
import * as engine from './pipeline/engine'
import { STALE_AFTER_MIN, type Health } from './pipeline/plan'
import { addTrace, truckLabel } from './pipeline/trace'
import { latestRun, loadInRun } from './lookups'
import { fmtAge, minutesBetween } from '../shared/time'
import type { Fact, InputCheck, Investigation, RerunResult } from '../shared/types'

const age = (from: string | null, to: string) => (from ? minutesBetween(from, to) : null)
const sourceName = (link: string) => link.replace('raw:', '').split('/')[0].toUpperCase()

export function investigate(loadId: string): Investigation {
  const load = db.one('SELECT * FROM loads WHERE id = ?', loadId)
  if (!load) throw new Error(`No load ${loadId}`)
  const lane = `${load.origin_city} → ${load.dest_city}`
  const timeline = db.all('SELECT * FROM trace WHERE load_id = ? ORDER BY at, id', loadId).map((e) => ({
    id: e.id, loadId: e.load_id, step: e.step, at: e.at, status: e.status, detail: e.detail, link: e.link,
  }))

  const run = latestRun()
  if (!run) {
    return {
      loadId, lane, run: null, decision: 'Not planned yet', inputs: [], output: null, timeline,
      verdict: { kind: 'none', title: 'Not planned yet', text: 'Press ③ Plan to get a recommendation for this load.', startAt: null },
    }
  }

  const snap = rawStore.getSnapshot(run.id)
  const { rec, dec, send } = loadInRun(run.id, loadId)
  const health: Health = JSON.parse(run.health_json)

  // 2. The data the engine saw, and where it came from.
  const inputs: InputCheck[] = [loadInput(snap, run, load)]
  if (rec?.truck_id) inputs.push(truckInput("Engine's pick", rec.truck_id, snap, run, load))
  if (dec?.pick_truck_id && dec.pick_truck_id !== rec?.truck_id) inputs.push(truckInput("Planner's pick", dec.pick_truck_id, snap, run, load))
  // Other trucks with bad data at plan time: the engine may have skipped one of them.
  const shown = new Set(inputs.map((i) => i.subject))
  for (const t of health.staleTrucks) {
    const check = truckInput('Also stale at plan time', t.truckId, snap, run, load)
    if (!shown.has(check.subject)) inputs.push(check)
  }

  const decision = !dec
    ? rec?.truck_id ? `Waiting for planner. Engine recommends ${truckLabel(rec.truck_id)}.` : 'No recommendation'
    : dec.action === 'accepted' ? `Planner accepted ${truckLabel(rec?.truck_id)}`
    : dec.action === 'changed' ? `Planner changed ${truckLabel(rec?.truck_id)} → ${truckLabel(dec.pick_truck_id)}`
    : `Planner rejected ${truckLabel(rec?.truck_id)}`

  const output = send ? {
    sent: truckLabel(send.truck_id),
    sentAt: send.sent_at,
    sentLink: `row:sends/${loadId}`,
    readBack: load.tms_raw_key ? { truck: truckLabel(load.tms_assigned_truck_id), link: `raw:${load.tms_raw_key}` } : null,
    result: send.result,
  } : null

  // 3. The verdict.
  const usedInputs = inputs.filter((i) => i.role !== 'Also stale at plan time')
  const bad = usedInputs.filter((i) => !i.ok)
  const otherStale = inputs.filter((i) => i.role === 'Also stale at plan time')
  const firstLink = (i: InputCheck) => i.notUsed[0]?.link ?? i.facts.find((f) => f.stale)?.link ?? null
  let verdict: Investigation['verdict']

  if (bad.length > 0) {
    // Input wrong: point to the connector and the raw record.
    const startAt = firstLink(bad[0])
    verdict = {
      kind: 'input',
      title: 'Input problem',
      text: bad.map(problemText).join(' ') + (startAt ? ` Start at the ${sourceName(startAt)} connector and this raw record.` : ''),
      startAt,
    }
  } else if (send?.result === 'overridden') {
    // Not a failure on our side: someone changed it in the TMS. Tell the planner.
    verdict = {
      kind: 'overridden',
      title: 'Changed in the TMS by someone else',
      text: `The inputs were right and we sent ${truckLabel(send.truck_id)}, but the TMS now shows ${truckLabel(load.tms_assigned_truck_id)}. Someone changed it in the TMS after we sent. Marked overridden: we don't write over it or retry.`,
      startAt: `raw:${load.tms_raw_key}`,
    }
  } else if (dec && dec.action !== 'accepted') {
    // Input right: the question is the engine. Re-run it on the saved snapshot.
    let text = `The data the engine used for this load was fresh. Re-run ${run.model_version} on snapshot ${run.id} to see if it gives the same answer.`
    if (otherStale.length > 0) {
      const names = otherStale.map((i) => i.subject).join(', ')
      text += ` But ${names} had bad data at plan time, so the engine may have passed over ${otherStale.length > 1 ? 'them' : 'it'}.` +
        ` If the planner wanted ${otherStale.length > 1 ? 'one of those trucks' : 'that truck'}, it's an input problem: see below.`
    }
    verdict = { kind: 'engine', title: 'Inputs were right: question the engine', text, startAt: otherStale[0] ? firstLink(otherStale[0]) : null }
  } else {
    verdict = {
      kind: 'none',
      title: 'Nothing wrong found',
      text: send?.result === 'confirmed' ? 'Inputs were fresh and the assignment is confirmed in the TMS.' : 'Inputs were fresh at plan time.',
      startAt: null,
    }
  }

  return { loadId, lane, run: { id: run.id, modelVersion: run.model_version, createdAt: run.created_at }, decision, inputs, output, verdict, timeline }
}

function problemText(i: InputCheck): string {
  const parts: string[] = []
  for (const f of i.facts) {
    if (!f.stale) continue
    const label = f.label.replace(/ \(.*\)$/, '').toLowerCase() // "Position (ELD)" -> "position"
    parts.push(f.ageMin === null ? `${label} was missing in the snapshot` : `${label} was ${fmtAge(f.ageMin)} old in the snapshot`)
  }
  for (const n of i.notUsed) parts.push(`a newer ${n.what} was quarantined (${n.reason}), so the engine never saw it`)
  return `${i.role} ${i.subject}: ${parts.join('; ')}.`
}

function loadInput(snap: any, run: any, current: any): InputCheck {
  const s = snap.loads.find((l: any) => l.id === current.id)
  const what = (l: any) => (l.edi_tender_id ? `EDI 204 tender ${l.edi_tender_id}` : `TMS load ${l.tms_load_id}`)
  const fact: Fact = s
    ? {
        label: 'Load details',
        value: `${what(s)} · needs ${s.equipment ?? 'any equipment'} · pickup ${new Date(s.pickup_at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`,
        link: `raw:${s.raw_key}`, ageMin: age(s.data_at, run.created_at), stale: false,
        now: current.raw_key !== s.raw_key
          ? { value: what(current), link: `raw:${current.raw_key}`, ageMin: age(current.data_at, new Date().toISOString()) }
          : null,
      }
    : { label: 'Load details', value: 'not in the snapshot', link: null, ageMin: null, stale: true, now: null }
  const notUsed = newerQuarantined('load_id', current.id, s?.data_at ?? null, run.created_at)
  return { role: 'Load', subject: `${current.id} · ${current.origin_city} → ${current.dest_city}`, facts: [fact], notUsed, ok: !fact.stale && notUsed.length === 0 }
}

function truckInput(role: string, truckId: string, snap: any, run: any, load: any): InputCheck {
  const s = snap.trucks.find((t: any) => t.id === truckId)
  const d = snap.drivers.find((x: any) => x.truck_id === truckId)
  const current = db.one('SELECT * FROM trucks WHERE id = ?', truckId)
  const where = (t: any) => t.lat == null ? 'no position'
    : `${t.lat.toFixed(2)}, ${t.lon.toFixed(2)} · ${Math.round(engine.milesBetween(load.origin_lat, load.origin_lon, t.lat, t.lon))} mi from origin`

  const positionAge = age(s?.position_at ?? null, run.created_at)
  const position: Fact = {
    label: 'Position (ELD)',
    value: s ? where(s) : 'not in the snapshot',
    link: s?.position_raw_key ? `raw:${s.position_raw_key}` : null,
    ageMin: positionAge,
    stale: positionAge === null || positionAge > STALE_AFTER_MIN,
    now: current && current.position_raw_key !== s?.position_raw_key
      ? { value: where(current), link: current.position_raw_key ? `raw:${current.position_raw_key}` : null, ageMin: age(current.position_at, new Date().toISOString()) }
      : null,
  }
  const truckRecord: Fact = {
    label: 'Truck (TMS)',
    value: s ? `${s.tms_truck_id} · ${s.equipment ?? 'equipment unknown'} · ELD device ${s.eld_device_id}` : 'not in the snapshot',
    link: s?.raw_key ? `raw:${s.raw_key}` : null,
    ageMin: null, stale: !s, now: null,
  }
  const driverRecord: Fact = {
    label: 'Driver (TMS)',
    value: d ? `${d.name} · ${d.tms_driver_id}` : 'no driver in the snapshot',
    link: d?.raw_key ? `raw:${d.raw_key}` : null,
    ageMin: null, stale: !d, now: null,
  }
  const facts = [position, truckRecord, driverRecord]
  const notUsed = newerQuarantined('truck_id', truckId, s?.position_at ?? null, run.created_at)
  return { role, subject: truckLabel(truckId), facts, notUsed, ok: facts.every((f) => !f.stale) && notUsed.length === 0 }
}

// Records for this item that were quarantined before the plan was made AND are newer than
// the data the snapshot had, so the engine missed them. An older bad record doesn't matter.
function newerQuarantined(column: 'truck_id' | 'load_id', id: string, snapshotTime: string | null, runAt: string) {
  return db.all(`SELECT * FROM quarantine WHERE ${column} = ? AND created_at <= ?`, id, runAt).flatMap((q) => {
    const env = safeRaw(q.raw_key)
    const happened = env?.payload?.at ?? env?.eventTime ?? null // for a ping, when the position was taken
    const newer = !snapshotTime || !happened || isNaN(Date.parse(happened)) || Date.parse(happened) > Date.parse(snapshotTime)
    if (!newer) return []
    return [{
      what: env ? `${env.source.toUpperCase()} ${env.kind}` : 'record',
      reason: q.reason,
      link: `raw:${q.raw_key}`,
      ageMin: env ? age(env.eventTime, runAt) : null,
    }]
  })
}

function safeRaw(key: string) {
  try { return rawStore.getRaw(key) } catch { return null }
}

// "Input right = re-run the same model version on the saved snapshot."
export function rerunEngine(loadId: string): RerunResult {
  const run = latestRun()
  if (!run) throw new Error('No plan to re-run')
  const snap = rawStore.getSnapshot(run.id)
  const { rec: before } = loadInRun(run.id, loadId)
  const again = engine.recommend(snap).find((r) => r.loadId === loadId)
  const result: RerunResult = {
    sameModel: engine.MODEL_VERSION === run.model_version,
    modelVersion: engine.MODEL_VERSION,
    truck: again?.truckId ? truckLabel(again.truckId) : null,
    miles: again?.miles ?? null,
    sameAsBefore: again?.truckId === before?.truck_id,
  }
  addTrace(loadId, 're-run', 'ok',
    `Re-ran ${result.modelVersion} on snapshot ${run.id}: ${result.truck ?? 'no truck'}${result.sameAsBefore ? ', same as before' : ', different from before'}`,
    `snapshot:${run.id}`)
  return result
}
