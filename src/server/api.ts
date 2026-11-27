// Server functions the screen calls. Each one is a thin wrapper around the pipeline.
import { createServerFn } from '@tanstack/react-start'
import * as steps from './pipeline/steps'
import * as send from './pipeline/send'
import * as views from './views'
import * as investigation from './investigate'
import { listDatasets as list } from './datasets'

// Reset: clear everything; the screen goes back to empty.
export const resetAll = createServerFn({ method: 'POST' }).handler(() => {
  steps.resetAll()
  return views.getRunView()
})

// ① Load: start fresh; read the data set's partner records, save raw, queue.
export const loadData = createServerFn({ method: 'POST' })
  .validator((d: { dataset: string }) => d)
  .handler(({ data }) => {
    steps.loadData(data.dataset)
    return views.getRunView()
  })

// ② Process: validate, match ids, update current state or quarantine.
export const processData = createServerFn({ method: 'POST' }).handler(() => {
  steps.processData()
  return views.getRunView()
})

// ③ Plan: snapshot, data health, engine, hard-rule checks.
export const makePlan = createServerFn({ method: 'POST' }).handler(() => {
  steps.makePlan()
  return views.getRunView()
})

export const getRunView = createServerFn({ method: 'GET' }).handler(() => views.getRunView())

// Planner: accept, change (with their pick) or reject. Accept/change also sends to the TMS.
export const decide = createServerFn({ method: 'POST' })
  .validator((d: { loadId: string; action: send.Action; truckId?: string }) => d)
  .handler(({ data }) => {
    send.decide(data.loadId, data.action, data.truckId)
    return views.getRunView()
  })

// "Read back from TMS": confirmed / overridden / waiting.
export const readBackFromTms = createServerFn({ method: 'POST' }).handler(() => {
  send.readBackFromTms()
  return views.getRunView()
})

// The investigation for one load: where its data came from and where the problem started.
export const investigate = createServerFn({ method: 'GET' })
  .validator((d: { loadId: string }) => d)
  .handler(({ data }) => investigation.investigate(data.loadId))

// "Input right = re-run the same model version on the saved snapshot."
export const rerunEngine = createServerFn({ method: 'POST' })
  .validator((d: { loadId: string }) => d)
  .handler(({ data }) => investigation.rerunEngine(data.loadId))

// The Incoming records tab.
export const getRecords = createServerFn({ method: 'GET' }).handler(() => views.getRecords())

// Returned as text so any JSON shape passes through.
export const getRecord = createServerFn({ method: 'GET' })
  .validator((d: { link: string }) => d)
  .handler(({ data }) => JSON.stringify(views.getRecord(data.link), null, 2))

export const listDatasets = createServerFn({ method: 'GET' }).handler(() => list())

// What a data set contains and what to expect, shown before you press Load.
export const getDatasetInfo = createServerFn({ method: 'GET' })
  .validator((d: { dataset: string }) => d)
  .handler(({ data }) => views.getDatasetInfo(data.dataset))
