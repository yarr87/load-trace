// One compact bar: data set, the step buttons, Reset. Under it, one line about the data set
// and, once something has run, one line saying what each step did.
import { useState } from 'react'
import { Anchor, Button, Collapse, Group, List, Paper, SegmentedControl, Stack, Text } from '@mantine/core'
import type { DatasetInfo, RunView } from '../shared/types'

export type StepKey = 'load' | 'process' | 'plan' | 'readback'

interface Props {
  datasets: { id: string; name: string }[]
  dataset: string
  onDataset: (id: string) => void
  info: DatasetInfo | null
  view: RunView
  busy: string | null
  onStep: (step: StepKey) => void
  onReset: () => void
  onOpenProblems: () => void
}

export function TopBar({ datasets, dataset, onDataset, info, view, busy, onStep, onReset, onOpenProblems }: Props) {
  const [showExpect, setShowExpect] = useState(false)
  const { pipeline: p, run, sends: s, problems } = view
  const loadedOther = p.dataset !== null && p.dataset !== dataset

  const steps: { key: StepKey; label: string; done: boolean; enabled: boolean }[] = [
    { key: 'load', label: '① Load', done: !!p.load && !loadedOther, enabled: true },
    { key: 'process', label: '② Process', done: !!p.process, enabled: !!p.load && !p.process && !loadedOther },
    { key: 'plan', label: '③ Plan', done: !!run, enabled: !!p.process && !run && !loadedOther },
    { key: 'readback', label: '④ Read back from TMS', done: false, enabled: s.notReadBack + s.waiting > 0 && !loadedOther },
  ]
  const next = steps.find((x) => x.enabled && !x.done)?.key

  return (
    <Paper withBorder radius="md" p="sm">
      <Stack gap={6}>
        <Group justify="space-between" wrap="wrap" gap="sm">
          <Group gap="md" wrap="wrap">
            <Text fw={700} size="lg">Load Trace</Text>
            <SegmentedControl size="xs" value={dataset} onChange={onDataset}
              data={datasets.map((d) => ({ value: d.id, label: d.name }))} />
          </Group>
          <Group gap={6} wrap="wrap">
            {steps.map((x) => (
              <Button key={x.key} size="xs" onClick={() => onStep(x.key)} loading={busy === x.key}
                disabled={!x.enabled || (!!busy && busy !== x.key)}
                variant={x.key === next ? 'filled' : x.done ? 'light' : 'default'} color={x.done && x.key !== next ? 'teal' : undefined}>
                {x.done && x.key !== next ? '✓ ' : ''}{x.label}
              </Button>
            ))}
            <Button size="xs" variant="subtle" color="gray" onClick={onReset} disabled={!!busy || !p.load}>Reset</Button>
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

        {p.load && !loadedOther && (
          <Group gap="lg" wrap="wrap">
            <Text size="sm">① {p.load.total} records saved ({Object.entries(p.load.bySource).map(([k, n]) => `${n} ${k.toUpperCase()}`).join(' · ')})</Text>
            {p.process && (
              <Text size="sm">② {p.process.accepted} accepted ·{' '}
                <Text span c={p.process.quarantined ? 'orange' : undefined} fw={p.process.quarantined ? 700 : undefined}>{p.process.quarantined} quarantined</Text>
              </Text>
            )}
            {run && (
              <Text size="sm">
                ③ Plan {run.id} · {run.modelVersion}
                {run.status === 'withheld' && <Text span c="red" fw={700}> · withheld</Text>}
                {run.staleTrucks.length > 0 && <Text span c="orange" fw={700}> · ⚠ stale at plan time: {run.staleTrucks.join(', ')}</Text>}              </Text>
            )}
            {s.confirmed + s.overridden + s.waiting > 0 && (
              <Text size="sm">④ {s.confirmed} confirmed ·{' '}
                <Text span c={s.overridden ? 'yellow.8' : undefined} fw={s.overridden ? 700 : undefined}>{s.overridden} changed in TMS</Text>
                {s.waiting > 0 && ` · ${s.waiting} waiting`}
              </Text>
            )}
            {problems.length > 0 && (
              <Button size="compact-xs" variant="light" color="orange" radius="xl" onClick={onOpenProblems}>
                ⚠ {problems.length} problem{problems.length > 1 ? 's' : ''}
              </Button>
            )}
          </Group>
        )}
      </Stack>
    </Paper>
  )
}
