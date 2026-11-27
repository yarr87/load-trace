// B2 §1, In + "Matching IDs" + "Quarantine": validate, match partner ids to ours, update
// current state only if newer.
// Unusable records (can't read, can't match, impossible value) go to quarantine; the item
// keeps its last good data. TMS creates trucks and drivers; TMS or a tender creates loads;
// ELD only updates existing trucks.
// Every update saves the raw key that caused it, so the diagnosis can trace data to its source.
import * as db from '../infra/db'
import * as rawStore from '../infra/rawStore'
import * as queue from '../infra/queue'
import { addTrace } from './trace'
import type { RawEnvelope } from '../../shared/types'

const MAX_SPEED_MPH = 100

interface Outcome {
  status: 'ok' | 'ignored' | 'quarantined'
  result: string // what happened, in words, for the Incoming records tab
}

export function processQueue() {
  queue.drain((rawKey) => {
    const outcome = normalizeOne(rawKey)
    db.run('INSERT OR REPLACE INTO record_log (raw_key, status, result, processed_at) VALUES (?, ?, ?, ?)',
      rawKey, outcome.status, outcome.result, new Date().toISOString())
  })
}

function normalizeOne(rawKey: string): Outcome {
  let env: RawEnvelope
  try {
    env = rawStore.getRaw(rawKey)
  } catch {
    return quarantine(rawKey, rawKey.split('/')[0], "Can't read record")
  }
  switch (`${env.source}.${env.kind}`) {
    case 'tms.truck': return upsertTruck(env, rawKey)
    case 'tms.driver': return upsertDriver(env, rawKey)
    case 'tms.load':
    case 'edi.tender': return upsertLoad(env, rawKey)
    case 'eld.ping': return applyPing(env, rawKey)
    case 'tms.assignment': return applyAssignment(env, rawKey)
    default: return quarantine(rawKey, env.source, `Unknown record type ${env.source}.${env.kind}`)
  }
}

function quarantine(rawKey: string, source: string, reason: string, ids: { truckId?: string; loadId?: string } = {}): Outcome {
  db.run(
    'INSERT INTO quarantine (raw_key, source, reason, truck_id, load_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    rawKey, source, reason, ids.truckId ?? null, ids.loadId ?? null, new Date().toISOString(),
  )
  if (ids.loadId) addTrace(ids.loadId, 'quarantined', 'fail', reason, `raw:${rawKey}`)
  return { status: 'quarantined', result: `quarantined: ${reason}` }
}

const IGNORED: Outcome = { status: 'ignored', result: 'older than what we have; ignored' }

// Our own ids: T1, T2, ... / D1, ... / L1, ...
function nextId(table: string, prefix: string) {
  const { n } = db.one(`SELECT COUNT(*) AS n FROM ${table}`)!
  return `${prefix}${n + 1}`
}

function upsertTruck(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  if (!p.truckRef) return quarantine(rawKey, env.source, 'Truck record has no truckRef')
  const existing = db.one('SELECT * FROM trucks WHERE tms_truck_id = ?', p.truckRef)
  if (!existing) {
    const id = nextId('trucks', 'T')
    db.run('INSERT INTO trucks (id, tms_truck_id, eld_device_id, equipment, raw_key, data_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, p.truckRef, p.eldDevice, p.equipment ?? null, rawKey, env.eventTime)
    return { status: 'ok', result: `created truck ${id} (${p.equipment ?? 'equipment unknown'})` }
  }
  if (env.eventTime <= existing.data_at) return IGNORED
  db.run('UPDATE trucks SET eld_device_id = ?, equipment = ?, raw_key = ?, data_at = ? WHERE id = ?',
    p.eldDevice, p.equipment ?? null, rawKey, env.eventTime, existing.id)
  return { status: 'ok', result: `updated truck ${existing.id}` }
}

function upsertDriver(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  const truck = db.one('SELECT id FROM trucks WHERE tms_truck_id = ?', p.truckRef)
  if (!truck) return quarantine(rawKey, env.source, `Driver ${p.driverRef} points to unknown truck ${p.truckRef}`)
  const existing = db.one('SELECT * FROM drivers WHERE tms_driver_id = ?', p.driverRef)
  if (!existing) {
    const id = nextId('drivers', 'D')
    db.run('INSERT INTO drivers (id, tms_driver_id, name, truck_id, raw_key, data_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, p.driverRef, p.name, truck.id, rawKey, env.eventTime)
    return { status: 'ok', result: `created driver ${id} (${p.name}) on truck ${truck.id}` }
  }
  if (env.eventTime <= existing.data_at) return IGNORED
  db.run('UPDATE drivers SET name = ?, truck_id = ?, raw_key = ?, data_at = ? WHERE id = ?', p.name, truck.id, rawKey, env.eventTime, existing.id)
  return { status: 'ok', result: `updated driver ${existing.id}` }
}

function upsertLoad(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  const [refColumn, ref] = env.source === 'tms' ? ['tms_load_id', p.loadRef] : ['edi_tender_id', p.tenderId]
  const existing = db.one(`SELECT * FROM loads WHERE ${refColumn} = ?`, ref)
  const what = env.source === 'tms' ? `TMS load ${ref}` : `EDI 204 tender ${ref}`

  const o = p.origin ?? {}
  const valid = Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180 && !isNaN(Date.parse(p.pickupAt))
  if (!valid) return quarantine(rawKey, env.source, `${what}: bad origin or pickup time`, { loadId: existing?.id })

  if (!existing) {
    const id = nextId('loads', 'L')
    db.run(
      `INSERT INTO loads (id, ${refColumn}, raw_key, origin_city, origin_lat, origin_lon, dest_city, pickup_at, equipment, data_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ref, rawKey, o.city, o.lat, o.lon, p.dest?.city, p.pickupAt, p.equipment ?? null, env.eventTime,
    )
    addTrace(id, 'received', 'ok', `${what} from ${env.source.toUpperCase()}`, `raw:${rawKey}`, env.receivedTime)
    addTrace(id, 'normalized', 'ok', `Load ${id} created`, `row:loads/${id}`)
    return { status: 'ok', result: `created load ${id}: ${o.city} → ${p.dest?.city}, needs ${p.equipment ?? 'any equipment'}` }
  }
  if (env.eventTime <= existing.data_at) return IGNORED
  db.run('UPDATE loads SET raw_key = ?, origin_city = ?, origin_lat = ?, origin_lon = ?, dest_city = ?, pickup_at = ?, equipment = ?, data_at = ? WHERE id = ?',
    rawKey, o.city, o.lat, o.lon, p.dest?.city, p.pickupAt, p.equipment ?? null, env.eventTime, existing.id)
  addTrace(existing.id, 'received', 'ok', `${what} update`, `raw:${rawKey}`, env.receivedTime)
  addTrace(existing.id, 'normalized', 'ok', `Load ${existing.id} updated`, `row:loads/${existing.id}`)
  return { status: 'ok', result: `updated load ${existing.id}` }
}

function applyPing(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload ?? {}
  const truck = p.deviceId && db.one('SELECT * FROM trucks WHERE eld_device_id = ?', p.deviceId)

  // Can't read it: a required field is missing (e.g. the partner changed their format).
  const missing = ['deviceId', 'lat', 'lon', 'speedMph', 'at'].filter((f) => p[f] === undefined || p[f] === null)
  if (missing.length > 0) {
    return quarantine(rawKey, env.source, `Can't read ELD ping: missing ${missing.join(', ')}`, { truckId: truck?.id })
  }
  if (!truck) return quarantine(rawKey, env.source, `Can't match ELD device ${p.deviceId} to a truck`)

  if (Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) {
    return quarantine(rawKey, env.source, `Impossible position ${p.lat}, ${p.lon}`, { truckId: truck.id })
  }
  if (!(p.speedMph >= 0 && p.speedMph <= MAX_SPEED_MPH)) {
    return quarantine(rawKey, env.source, `Impossible speed: ${p.speedMph} mph`, { truckId: truck.id })
  }
  if (truck.position_at && p.at <= truck.position_at) return IGNORED

  // Position has its own time (position_at); data_at stays the TMS truck record's time.
  db.run('UPDATE trucks SET lat = ?, lon = ?, position_at = ?, position_raw_key = ? WHERE id = ?',
    p.lat, p.lon, p.at, rawKey, truck.id)
  return { status: 'ok', result: `truck ${truck.id} position updated` }
}

// A read-back from the TMS: which truck the TMS currently has on a load.
function applyAssignment(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  const load = db.one('SELECT id FROM loads WHERE tms_load_id = ? OR edi_tender_id = ?', p.loadRef, p.loadRef)
  if (!load) return quarantine(rawKey, env.source, `TMS assignment for unknown load ${p.loadRef}`)
  const truck = db.one('SELECT id FROM trucks WHERE tms_truck_id = ?', p.truckRef)
  if (!truck) return quarantine(rawKey, env.source, `TMS assignment uses unknown truck ${p.truckRef}`, { loadId: load.id })
  db.run('UPDATE loads SET tms_assigned_truck_id = ?, tms_raw_key = ? WHERE id = ?', truck.id, rawKey, load.id)
  return { status: 'ok', result: `TMS has truck ${truck.id} on load ${load.id}` }
}
