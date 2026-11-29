// The one screen: the top bar (data set + steps), where each load is, and the investigation
// for the selected load. Changing or rejecting a recommendation opens its investigation.
import { useEffect, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Alert, Container, Paper, Stack, Tabs, Text } from '@mantine/core'
import {
  getRunView, listDatasets, getDatasetInfo, loadData, processData, makePlan, decide, readBackFromTms, resetAll,
} from '../server/api'
import type { DatasetInfo, RunView } from '../shared/types'
import { TopBar, type StepKey } from '../components/TopBar'
import { PlanTable } from '../components/PlanTable'
import { RecordsTable } from '../components/RecordsTable'
import { InvestigationPanel } from '../components/InvestigationPanel'
import { ProblemsDrawer } from '../components/ProblemsDrawer'
import { RecordModal } from '../components/RecordModal'

export const Route = createFileRoute('/')({
  loader: async () => ({ view: await getRunView(), datasets: await listDatasets() }),
  component: Home,
})

function Home() {
  const loaded = Route.useLoaderData()
  const [view, setView] = useState<RunView>(loaded.view)
  const [dataset, setDataset] = useState(loaded.view.pipeline.dataset ?? loaded.datasets[0]?.id ?? '')
  const [info, setInfo] = useState<DatasetInfo | null>(null)
  const [tab, setTab] = useState<string | null>('loads')
  const [selected, setSelected] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [problemsOpen, setProblemsOpen] = useState(false)
  const [recordLink, setRecordLink] = useState<string | null>(null)

  useEffect(() => {
    if (dataset) getDatasetInfo({ data: { dataset } }).then(setInfo)
  }, [dataset])

  // When a load is selected, bring its investigation into view.
  useEffect(() => {
    if (selected) document.getElementById('investigation')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [selected])

  // Run a server call and show the result. Returns the new view, or null if it failed.
  async function act(name: string, call: () => Promise<RunView>): Promise<RunView | null> {
    setBusy(name)
    setError(null)
    try {
      const next = await call()
      setView(next)
      return next
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      return null
    } finally {
      setBusy(null)
    }
  }

  async function onStep(step: StepKey) {
    if (step === 'load') {
      setSelected(null)
      if (await act('load', () => loadData({ data: { dataset } }))) setTab('records')
    }
    if (step === 'process') await act('process', () => processData())
    if (step === 'plan') {
      if (await act('plan', () => makePlan())) setTab('loads')
    }
    if (step === 'readback') {
      const next = await act('readback', () => readBackFromTms())
      // If the read-back found an override, open that load's investigation.
      const overridden = next?.rows.find((r) => r.progress.end === 'overridden')
      if (overridden) { setSelected(overridden.loadId); setTab('loads') }
    }
  }

  return (
    <Container size="xl" py="md">
      <Stack gap="md">
        <TopBar
          datasets={loaded.datasets}
          dataset={dataset}
          onDataset={setDataset}
          info={info}
          view={view}
          busy={busy}
          onStep={onStep}
          onOpenStore={(store) => {
            // Each store opens what it holds: a tab below, or the file itself.
            if (store === 'partner') setRecordLink(`dataset:${dataset}`)
            if (store === 'raw') setTab('records')
            if (store === 'db') setTab('loads')
            if (store === 'snapshot' && view.run) setRecordLink(`snapshot:${view.run.id}`)
            if (store === 'tms') setRecordLink('tms:')
          }}
          onReset={() => { setSelected(null); act('reset', () => resetAll()) }}
          onOpenProblems={() => setProblemsOpen(true)}
        />
        {error && <Alert color="red" title="That didn't work" withCloseButton onClose={() => setError(null)}>{error}</Alert>}

        {!view.pipeline.load ? (
          <Paper withBorder radius="md" p="xl">
            <Text fw={600}>Nothing loaded yet.</Text>
            <Text c="dimmed">Pick a data set above, then press ① Load.</Text>
          </Paper>
        ) : (
          <Stack gap="md">
            <div>
              <Tabs value={tab} onChange={setTab}>
                <Tabs.List mb="sm">
                  <Tabs.Tab value="loads">Where each load is ({view.rows.length})</Tabs.Tab>
                  <Tabs.Tab value="records">Incoming records ({view.pipeline.load.total})</Tabs.Tab>
                </Tabs.List>
                <Tabs.Panel value="loads">
                  <PlanTable
                    view={view}
                    busy={busy}
                    selected={selected}
                    onOpen={setSelected}
                    onDecide={async (loadId, action, truckId) => {
                      const ok = await act(`decide-${loadId}`, () => decide({ data: { loadId, action, truckId } }))
                      // A change or reject means "this looks wrong": open the investigation.
                      if (ok && action !== 'accepted') setSelected(loadId)
                    }}
                  />
                </Tabs.Panel>
                <Tabs.Panel value="records">
                  <RecordsTable view={view} onOpenRecord={setRecordLink} />
                </Tabs.Panel>
              </Tabs>
            </div>
            {/* Below the table, full width, so the table is never squeezed. */}
            <div id="investigation">
              <InvestigationPanel loadId={selected} view={view} onOpenRecord={setRecordLink} />
            </div>
          </Stack>
        )}
      </Stack>

      <ProblemsDrawer
        opened={problemsOpen}
        onClose={() => setProblemsOpen(false)}
        view={view}
        onOpenLoad={(id) => { setProblemsOpen(false); setSelected(id); setTab('loads') }}
        onOpenRecord={setRecordLink}
      />
      <RecordModal link={recordLink} onClose={() => setRecordLink(null)} />
    </Container>
  )
}
