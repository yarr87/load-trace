// The top of the screen: data set picker, Reset and problems; a line about the data set;
// then the pipeline strip showing where the data is, with the step buttons.
import { useState } from 'react'
import { Anchor, Button, Collapse, Group, List, Paper, SegmentedControl, Stack, Text } from '@mantine/core'
import type { DatasetInfo, RunView } from '../shared/types'
import { PipelineStrip, type StepKey, type Store } from './PipelineStrip'

export type { StepKey, Store }

interface Props {
  datasets: { id: string; name: string }[]
  dataset: string
  onDataset: (id: string) => void
  info: DatasetInfo | null
  view: RunView
  busy: string | null
  onStep: (step: StepKey) => void
  onOpenStore: (store: Store) => void
  onReset: () => void
  onOpenProblems: () => void
}

export function TopBar({ datasets, dataset, onDataset, info, view, busy, onStep, onOpenStore, onReset, onOpenProblems }: Props) {
  const [showExpect, setShowExpect] = useState(false)
  const { pipeline: p, problems } = view
  const loadedOther = p.dataset !== null && p.dataset !== dataset

  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={8}>
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Group gap="md" wrap="wrap">
            <Text fw={700} size="lg">Load Trace</Text>
            <SegmentedControl size="xs" value={dataset} onChange={onDataset}
              data={datasets.map((d) => ({ value: d.id, label: d.name }))} />
          </Group>
          <Group gap={6}>
            {problems.length > 0 && (
              <Button size="compact-sm" variant="light" color="orange" radius="xl" onClick={onOpenProblems}>
                ⚠ {problems.length} problem{problems.length > 1 ? 's' : ''}
              </Button>
            )}
            <Button size="compact-sm" variant="subtle" color="gray" onClick={onReset} disabled={!!busy || !p.load}>Reset</Button>
          </Group>
        </Group>

        {info && (
          <>
            <Text size="sm" c="dimmed">{info.description}</Text>
            <Text size="sm">
              <b>Try this:</b> ① Load → ② Process → ③ Plan, then {info.tryThis.charAt(0).toLowerCase() + info.tryThis.slice(1)}{' '}
              <Anchor component="button" size="sm" onClick={() => setShowExpect((v) => !v)}>
                {showExpect ? 'Hide what should happen' : 'What should happen?'}
              </Anchor>
            </Text>
          </>
        )}
        <Collapse expanded={showExpect}>
          <List size="sm" c="dimmed" spacing={2}>{info?.expect.map((e) => <List.Item key={e}>{e}</List.Item>)}</List>
        </Collapse>

        {loadedOther && <Text size="sm" c="orange">Showing "{datasets.find((d) => d.id === p.dataset)?.name}". Press ① Load to switch.</Text>}

        <PipelineStrip view={view} info={info} stale={loadedOther} busy={busy} onStep={onStep} onOpenStore={onOpenStore} />
      </Stack>
    </Paper>
  )
}
