// Types shared by the server and the screen.

export type Source = 'tms' | 'eld' | 'edi'

// What a connector saves to the raw store: the payload exactly as received, plus tags.
export interface RawEnvelope {
  customer: string
  source: Source
  kind: 'truck' | 'driver' | 'load' | 'tender' | 'ping' | 'assignment'
  eventTime: string // when it happened at the partner
  receivedTime: string // when we read it
  payload: any
}

export type TraceStatus = 'ok' | 'warn' | 'fail' | 'pending'

export interface TraceEvent {
  id: number
  loadId: string
  step: string
  at: string
  status: TraceStatus
  detail: string
  link: string | null // "raw:eld/007-ping.json", "snapshot:r-1205", or "row:loads/L2"
}

export interface Problem {
  kind: 'quarantined' | 'stale' | 'withheld' | 'overridden' | 'waiting'
  title: string
  detail: string
  loadIds: string[]
  link: string | null
}

// The steps shown as the progress bar on each row.
export const STEPS = ['received', 'normalized', 'in run', 'recommended', 'decided', 'sent', 'confirmed'] as const

export interface PlanRow {
  loadId: string
  lane: string
  pickupAt: string
  equipment: string | null // what the load needs: "dry van", "reefer"
  recTruckId: string | null // "T1"
  recTruck: string | null // "T1 · Ana"
  recEquipment: string | null // the recommended truck's equipment
  recMiles: number | null
  decision: 'accepted' | 'changed' | 'rejected' | null
  pickTruck: string | null
  progress: {
    reached: number // index into STEPS
    end: 'ok' | 'fail' | 'current' | 'waiting' | 'overridden'
    warnAt: number | null // index of the first step with a warning
    label: string
  }
}

export interface TruckOption {
  id: string
  label: string // "T2 · Ben"
  equipment: string | null
  positionAgeMin: number | null
  onLoad: string | null // the load this truck is recommended for or sent on, if any
}

// What the Load and Process buttons did, for the step cards.
export interface PipelineState {
  dataset: string | null // id of the loaded data set
  load: { at: string; total: number; bySource: Record<string, number> } | null
  // What's in each store right now, for the pipeline strip.
  rawFiles: number // files in the raw store ("S3")
  queued: number // keys waiting in the queue ("SQS")
  db: { trucks: number; drivers: number; loads: number; quarantined: number }
  process: { at: string; accepted: number; quarantined: number; trucks: number; drivers: number; loads: number } | null
}

export interface RunView {
  pipeline: PipelineState
  run: {
    id: string
    dataset: string
    modelVersion: string
    createdAt: string
    status: 'ok' | 'withheld'
    // Trucks whose data was stale when the plan was made, shown once in the top bar so the
    // planner knows before deciding. "T2 · Ben (4h 0m old)"
    staleTrucks: string[]
  } | null
  rows: PlanRow[]
  problems: Problem[]
  trucks: TruckOption[]
  sends: { confirmed: number; overridden: number; waiting: number; notReadBack: number }
}

// The selected data set, as shown before you press Load.
export interface DatasetInfo {
  id: string
  name: string
  description: string
  tryThis: string
  expect: string[]
  recordCount: number // partner records in the data set file
}

// One row of the Incoming records tab: a raw record and what the normalizer did with it.
export interface RecordRow {
  rawKey: string
  source: string
  kind: string
  partnerRef: string
  eventTime: string
  status: 'queued' | 'ok' | 'ignored' | 'quarantined'
  result: string
}

// ---- The investigation for one load (the diagnosis from the design) ----

// One piece of data the engine used, and the raw record it came from.
export interface Fact {
  label: string // "Position"
  value: string // "32.91, -96.64 · 13 mi from origin"
  link: string | null // the raw record that set it
  ageMin: number | null // how old it was when the plan was made
  stale: boolean
  // Current data, if it's different from what the engine saw ("in the snapshot vs now").
  now: { value: string; link: string | null; ageMin: number | null } | null
}

// The load, the engine's truck, or the planner's pick.
export interface InputCheck {
  role: string // "Load", "Engine's pick", "Planner's pick", "Also stale at plan time"
  subject: string // "L2 · Dallas → Oklahoma City" or "T2 · Ben"
  facts: Fact[]
  // Newer records for this item that were quarantined, so the engine never saw them.
  notUsed: { what: string; reason: string; link: string; ageMin: number | null }[]
  ok: boolean
}

export interface Investigation {
  loadId: string
  lane: string
  run: { id: string; modelVersion: string; createdAt: string } | null
  decision: string // "Planner changed T1 · Ana → T2 · Ben"
  inputs: InputCheck[]
  output: {
    sent: string // "T4 · Dee"
    sentAt: string
    sentLink: string
    readBack: { truck: string; link: string } | null
    result: 'sent' | 'confirmed' | 'overridden' | 'waiting'
  } | null
  verdict: {
    kind: 'input' | 'overridden' | 'engine' | 'none'
    title: string
    text: string
    startAt: string | null // the raw record to look at first
  }
  timeline: TraceEvent[]
}

export interface RerunResult {
  sameModel: boolean
  modelVersion: string
  truck: string | null
  miles: number | null
  sameAsBefore: boolean
}
