// Stand-in for Aurora: SQLite through Node's built-in node:sqlite.
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

// Every *_raw_key / raw_key column says which raw record set that data: the lineage
// the diagnosis follows back to a connector.
const SCHEMA = `
  CREATE TABLE trucks (
    id TEXT PRIMARY KEY, tms_truck_id TEXT, eld_device_id TEXT, equipment TEXT, raw_key TEXT,
    lat REAL, lon REAL, position_at TEXT, position_raw_key TEXT,
    data_at TEXT);  -- event time of the TMS truck record; positions use position_at
  -- Shortcut: one fixed driver per truck. The engine picks a truck and its driver comes with it.
  CREATE TABLE drivers (
    id TEXT PRIMARY KEY, tms_driver_id TEXT, name TEXT, truck_id TEXT, raw_key TEXT, data_at TEXT);
  CREATE TABLE loads (
    id TEXT PRIMARY KEY, tms_load_id TEXT, edi_tender_id TEXT, raw_key TEXT,
    origin_city TEXT, origin_lat REAL, origin_lon REAL, dest_city TEXT, pickup_at TEXT, equipment TEXT,
    tms_assigned_truck_id TEXT,  -- OUR truck id that the TMS has on this load, as last read back
    tms_raw_key TEXT,            -- the raw record of that read-back
    data_at TEXT);
  -- What the normalizer did with each raw record.
  CREATE TABLE record_log (
    raw_key TEXT PRIMARY KEY, status TEXT, result TEXT, processed_at TEXT);
  CREATE TABLE quarantine (
    id INTEGER PRIMARY KEY, raw_key TEXT, source TEXT, reason TEXT,
    truck_id TEXT, load_id TEXT, created_at TEXT, open INTEGER DEFAULT 1);
  CREATE TABLE runs (
    id TEXT PRIMARY KEY, dataset TEXT, model_version TEXT, created_at TEXT,
    health_json TEXT, status TEXT);
  -- One row: which data set is loaded, and what the Load and Process steps did.
  CREATE TABLE pipeline_state (
    dataset TEXT, loaded_at TEXT, load_json TEXT, processed_at TEXT, process_json TEXT);
  CREATE TABLE recommendations (
    run_id TEXT, load_id TEXT, truck_id TEXT, miles REAL, PRIMARY KEY (run_id, load_id));
  CREATE TABLE decisions (
    run_id TEXT, load_id TEXT, action TEXT, pick_truck_id TEXT, decided_at TEXT,
    PRIMARY KEY (run_id, load_id));
  CREATE TABLE sends (
    run_id TEXT, load_id TEXT, truck_id TEXT, sent_at TEXT, result TEXT, checked_at TEXT,
    PRIMARY KEY (run_id, load_id));
  CREATE TABLE trace (
    id INTEGER PRIMARY KEY, load_id TEXT, step TEXT, at TEXT, status TEXT, detail TEXT, link TEXT);
`

const FILE = 'data/app.db'

// Keep one connection across dev-server reloads.
const g = globalThis as unknown as { __db?: DatabaseSync }

export function db(): DatabaseSync {
  if (!g.__db) {
    fs.mkdirSync('data', { recursive: true })
    g.__db = new DatabaseSync(FILE)
    reset() // the app always starts empty: nothing shows until you press Load
  }
  return g.__db
}

// Drop and recreate the tables (deleting the file fails on Windows while it's open).
export function reset() {
  const tables = all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
  for (const t of tables) db().exec(`DROP TABLE ${t.name}`)
  db().exec(SCHEMA)
}

// Run fn in one transaction: either all of its database writes happen, or none do.
export function transaction<T>(fn: () => T): T {
  db().exec('BEGIN')
  try {
    const result = fn()
    db().exec('COMMIT')
    return result
  } catch (e) {
    db().exec('ROLLBACK')
    throw e
  }
}

// Small helpers so the pipeline reads plainly.
export const all = <T = any>(sql: string, ...params: any[]) => db().prepare(sql).all(...params) as T[]
export const one = <T = any>(sql: string, ...params: any[]) => db().prepare(sql).get(...params) as T | undefined
export const run = (sql: string, ...params: any[]) => db().prepare(sql).run(...params)
