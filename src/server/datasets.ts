// Sample data sets: one JSON file per data set in sample-data/.
// Each file says what it contains, what you should expect to see, and lists the partner
// records (TMS, ELD, EDI) exactly as the connectors would receive them.
// Times are written relative to when you press Load: "now-240m", "now+120m".
import fs from 'node:fs'
import path from 'node:path'
import type { Source, RawEnvelope } from '../shared/types'

const DIR = path.resolve('sample-data')

export interface FeedItem {
  source: Source
  kind: RawEnvelope['kind']
  eventTime: string
  payload: any
}

export interface Dataset {
  id: string // file name without .json
  name: string
  description: string
  tryThis: string // what to do in the app to see this data set's result
  expect: string[]
  customer: string
  records: FeedItem[]
  // Changes someone makes directly in the TMS after we send. No sample data set uses this
  // now, but the read-back handles it (B2 §1, Back: overridden, never overwrite a human).
  tmsChangesBeforeReadBack: { loadRef: string; truckRef: string; note: string }[]
}

export function listDatasets(): { id: string; name: string }[] {
  return fs.readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => readDataset(f.replace(/\.json$/, '')))
    .map((d) => ({ id: d.id, name: d.name }))
}

export function readDataset(id: string, now = new Date()): Dataset {
  if (!/^[\w-]+$/.test(id)) throw new Error(`Bad data set name: ${id}`)
  const text = fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8')
  return { id, ...resolveTimes(JSON.parse(text), now) }
}

// Replace every "now-240m" / "now+120m" string with a real timestamp.
function resolveTimes(value: any, now: Date): any {
  if (typeof value === 'string') {
    const m = value.match(/^now([+-]\d+)m$/)
    return m ? new Date(now.getTime() + Number(m[1]) * 60_000).toISOString() : value
  }
  if (Array.isArray(value)) return value.map((v) => resolveTimes(v, now))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveTimes(v, now)]))
  }
  return value
}
