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

// Fields each record type must have. A record missing one "can't be read" and is quarantined.
const REQUIRED: Record<string, string[]> = {
  'tms.truck': ['truckRef', 'eldDevice'],
  'tms.driver': ['driverRef', 'name', 'truckRef'],
  'tms.load': ['loadRef', 'origin.city', 'origin.lat', 'origin.lon', 'dest.city', 'pickupAt'],
  'edi.tender': ['tenderId', 'origin.city', 'origin.lat', 'origin.lon', 'dest.city', 'pickupAt'],
  'eld.ping': ['deviceId', 'lat', 'lon', 'speedMph', 'at'],
  'tms.assignment': ['loadRef', 'truckRef'],
}

interface Outcome {
  status: 'ok' | 'ignored' | 'quarantined'
  result: string // what happened, in words, for the Incoming records tab
}

export function processQueue() {
  queue.drain((rawKey) => {
    let outcome: Outcome
    try {
      outcome = normalizeOne(rawKey)
    } catch (e) {
      // An unexpected error quarantines this one record instead of stopping the rest.
      outcome = quarantine(rawKey, rawKey.split('/')[0], `Couldn't process: ${e instanceof Error ? e.message : e}`)
    }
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
  const type = `${env.source}.${env.kind}`
  const required = REQUIRED[type]
  if (!required) return quarantine(rawKey, env.source, `Unknown record type ${type}`)

  const p = env.payload ?? {}
  const missing = required.filter((path) => field(p, path) === undefined || field(p, path) === null)
  if (missing.length > 0) {
    return quarantine(rawKey, env.source, `Can't read ${env.kind}: missing ${missing.join(', ')}`, knownItem(type, p))
  }
  for (const path of ['at', 'pickupAt']) {
    if (required.includes(path) && isNaN(Date.parse(p[path]))) {
      return quarantine(rawKey, env.source, `Can't read ${env.kind}: ${path} isn't a valid time`, knownItem(type, p))
    }
  }

  switch (type) {
    case 'tms.truck': return upsertTruck(env, rawKey)
    case 'tms.driver': return upsertDriver(env, rawKey)
    case 'tms.load':
    case 'edi.tender': return upsertLoad(env, rawKey)
    case 'eld.ping': return applyPing(env, rawKey)
    default: return applyAssignment(env, rawKey)
  }
}

// "origin.lat" -> payload.origin.lat
const field = (payload: any, path: string) => path.split('.').reduce((v, k) => v?.[k], payload)

// The item a bad record belongs to, if we can tell, so the quarantine row links to it.
function knownItem(type: string, p: any): { truckId?: string; loadId?: string } {
  if (type === 'eld.ping' && p.deviceId) return { truckId: db.one('SELECT id FROM trucks WHERE eld_device_id = ?', p.deviceId)?.id }
  if (type === 'tms.load' && p.loadRef) return { loadId: db.one('SELECT id FROM loads WHERE tms_load_id = ?', p.loadRef)?.id }
  if (type === 'edi.tender' && p.tenderId) return { loadId: db.one('SELECT id FROM loads WHERE edi_tender_id = ?', p.tenderId)?.id }
  return {}
}

// Compare times as times, not as text (a "-05:00" offset sorts wrongly as text).
const notNewer = (time: string, than: string | null) => than !== null && Date.parse(time) <= Date.parse(than)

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
  const existing = db.one('SELECT * FROM trucks WHERE tms_truck_id = ?', p.truckRef)
  if (!existing) {
    const id = nextId('trucks', 'T')
    db.run('INSERT INTO trucks (id, tms_truck_id, eld_device_id, equipment, raw_key, data_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, p.truckRef, p.eldDevice, p.equipment ?? null, rawKey, env.eventTime)
    return { status: 'ok', result: `created truck ${id} (${p.equipment ?? 'equipment unknown'})` }
  }
  if (notNewer(env.eventTime, existing.data_at)) return IGNORED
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
  if (notNewer(env.eventTime, existing.data_at)) return IGNORED
  db.run('UPDATE drivers SET name = ?, truck_id = ?, raw_key = ?, data_at = ? WHERE id = ?', p.name, truck.id, rawKey, env.eventTime, existing.id)
  return { status: 'ok', result: `updated driver ${existing.id}` }
}

function upsertLoad(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  const [refColumn, ref] = env.source === 'tms' ? ['tms_load_id', p.loadRef] : ['edi_tender_id', p.tenderId]
  const existing = db.one(`SELECT * FROM loads WHERE ${refColumn} = ?`, ref)
  const what = env.source === 'tms' ? `TMS load ${ref}` : `EDI 204 tender ${ref}`

  const o = p.origin
  if (!Number.isFinite(o.lat) || !Number.isFinite(o.lon) || Math.abs(o.lat) > 90 || Math.abs(o.lon) > 180) {
    return quarantine(rawKey, env.source, `${what}: impossible origin ${o.lat}, ${o.lon}`, { loadId: existing?.id })
  }
  const pickupAt = new Date(p.pickupAt).toISOString()

  if (!existing) {
    const id = nextId('loads', 'L')
    db.run(
      `INSERT INTO loads (id, ${refColumn}, raw_key, origin_city, origin_lat, origin_lon, dest_city, pickup_at, equipment, data_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, ref, rawKey, o.city, o.lat, o.lon, p.dest.city, pickupAt, p.equipment ?? null, env.eventTime,
    )
    addTrace(id, 'received', 'ok', `${what} from ${env.source.toUpperCase()}`, `raw:${rawKey}`, env.receivedTime)
    addTrace(id, 'normalized', 'ok', `Load ${id} created`, `row:loads/${id}`)
    return { status: 'ok', result: `created load ${id}: ${o.city} → ${p.dest.city}, needs ${p.equipment ?? 'any equipment'}` }
  }
  if (notNewer(env.eventTime, existing.data_at)) return IGNORED
  db.run('UPDATE loads SET raw_key = ?, origin_city = ?, origin_lat = ?, origin_lon = ?, dest_city = ?, pickup_at = ?, equipment = ?, data_at = ? WHERE id = ?',
    rawKey, o.city, o.lat, o.lon, p.dest.city, pickupAt, p.equipment ?? null, env.eventTime, existing.id)
  addTrace(existing.id, 'received', 'ok', `${what} update`, `raw:${rawKey}`, env.receivedTime)
  addTrace(existing.id, 'normalized', 'ok', `Load ${existing.id} updated`, `row:loads/${existing.id}`)
  return { status: 'ok', result: `updated load ${existing.id}` }
}

function applyPing(env: RawEnvelope, rawKey: string): Outcome {
  const p = env.payload
  const truck = db.one('SELECT * FROM trucks WHERE eld_device_id = ?', p.deviceId)
  if (!truck) return quarantine(rawKey, env.source, `Can't match ELD device ${p.deviceId} to a truck`)

  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) {
    return quarantine(rawKey, env.source, `Impossible position ${p.lat}, ${p.lon}`, { truckId: truck.id })
  }
  if (!(p.speedMph >= 0 && p.speedMph <= MAX_SPEED_MPH)) {
    return quarantine(rawKey, env.source, `Impossible speed: ${p.speedMph} mph`, { truckId: truck.id })
  }
  if (notNewer(p.at, truck.position_at)) return IGNORED

  // Position has its own time (position_at); data_at stays the TMS truck record's time.
  db.run('UPDATE trucks SET lat = ?, lon = ?, position_at = ?, position_raw_key = ? WHERE id = ?',
    p.lat, p.lon, new Date(p.at).toISOString(), rawKey, truck.id)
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
