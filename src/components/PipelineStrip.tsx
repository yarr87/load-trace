// Where the data is: the stores it passes through, left to right. Each store shows what's in
// it now and has the button that fills it; click a store to open what it holds. The store
// the data most recently reached is marked "you are here".
// Five boxes share the width; on a narrow screen they wrap and the arrows are dropped.
import type { ReactNode } from 'react'
import { Badge, Box, Button, Paper, SimpleGrid, Stack, Text, UnstyledButton } from '@mantine/core'
import type { DatasetInfo, RunView } from '../shared/types'

export type StepKey = 'load' | 'process' | 'plan' | 'readback'
export type Store = 'partner' | 'raw' | 'db' | 'snapshot' | 'tms'

interface Props {
  view: RunView
  info: DatasetInfo | null
  stale: boolean // the selected data set isn't the one loaded
  busy: string | null
  onStep: (step: StepKey) => void
  onOpenStore: (store: Store) => void
}

export function PipelineStrip({ view, info, stale, busy, onStep, onOpenStore }: Props) {
  const { pipeline: p, run, sends: s } = view
  const sent = s.confirmed + s.overridden + s.waiting + s.notReadBack
  const loaded = !!p.load && !stale

  // How far the data has got, and which step is next.
  const here: Store = !loaded ? 'partner' : !p.process ? 'raw' : !run ? 'db' : sent === 0 ? 'snapshot' : 'tms'
  const steps: Record<StepKey, { done: boolean; enabled: boolean }> = {
    load: { done: loaded, enabled: true },
    process: { done: loaded && !!p.process, enabled: loaded && !p.process },
    plan: { done: loaded && !!run, enabled: loaded && !!p.process && !run },
    readback: { done: false, enabled: loaded && s.notReadBack + s.waiting > 0 },
  }
  const next = (['load', 'process', 'plan', 'readback'] as StepKey[]).find((k) => steps[k].enabled && !steps[k].done)

  const step = (key: StepKey, label: string) => (
    <Button size="compact-sm" fullWidth mt="auto" onClick={(e) => { e.stopPropagation(); onStep(key) }} loading={busy === key}
      disabled={!steps[key].enabled || (!!busy && busy !== key)}
      variant={key === next ? 'filled' : steps[key].done ? 'light' : 'default'}
      color={steps[key].done && key !== next ? 'teal' : undefined}>
      {steps[key].done && key !== next ? '✓ ' : ''}{label}
    </Button>
  )

  return (
    <SimpleGrid cols={{ base: 2, sm: 3, lg: 5 }} spacing="lg" verticalSpacing="sm">
      <StoreBox title="Partner systems" sub="TMS · ELD · EDI" here={here === 'partner'} filled arrow onClick={() => onOpenStore('partner')}>
        <Line>{info ? `${info.recordCount} records` : '—'}</Line>
        <Line dim>in the data set file</Line>
      </StoreBox>

      <StoreBox title="Raw store + queue" sub="S3 · SQS" here={here === 'raw'} filled={loaded} arrow onClick={() => onOpenStore('raw')}
        button={step('load', '① Load')}>
        <Line>{loaded ? p.rawFiles : 0} files, as received</Line>
        <Line>{loaded ? p.queued : 0} waiting in the queue</Line>
      </StoreBox>

      <StoreBox title="Database" sub="Aurora · current state" here={here === 'db'} filled={loaded && !!p.process} arrow onClick={() => onOpenStore('db')}
        button={step('process', '② Process')}>
        <Line>{p.db.trucks} trucks · {p.db.drivers} drivers · {p.db.loads} loads</Line>
        {p.db.quarantined > 0 && <Line warn>⚠ {p.db.quarantined} quarantined</Line>}
      </StoreBox>

      <StoreBox title={run ? `Snapshot ${run.id}` : 'Snapshot'} sub="S3 · the engine's input" here={here === 'snapshot'} filled={loaded && !!run} arrow
        onClick={() => onOpenStore('snapshot')} button={step('plan', '③ Plan')}>
        {run ? (
          <>
            <Line>{view.rows.filter((r) => r.recTruck).length} recommendations</Line>
            {run.status === 'withheld' && <Line warn>✕ plan withheld</Line>}
            {run.staleTrucks.map((t) => <Line key={t} warn>⚠ stale: {t}</Line>)}
          </>
        ) : <Line dim>not planned yet</Line>}
      </StoreBox>

      <StoreBox title="Customer TMS" sub="partner-tms.json" here={here === 'tms'} filled={loaded && sent > 0} onClick={() => onOpenStore('tms')}
        button={step('readback', '④ Read back')}>
        <Line>{sent} sent{loaded && run && sent === 0 ? ': decide loads below' : ''}</Line>
        {s.confirmed > 0 && <Line>✓ {s.confirmed} confirmed</Line>}
        {s.overridden > 0 && <Line warn>↺ {s.overridden} changed by someone</Line>}
        {s.waiting > 0 && <Line dim>{s.waiting} waiting</Line>}
      </StoreBox>
    </SimpleGrid>
  )
}

interface StoreBoxProps {
  title: string
  sub: string
  here: boolean
  filled: boolean
  arrow?: boolean // draw → to the next box (only when all five sit in one row)
  onClick: () => void
  button?: ReactNode // the step that fills this store
  children: ReactNode
}

function StoreBox({ title, sub, here, filled, arrow, onClick, button, children }: StoreBoxProps) {
  return (
    <Stack gap={4} style={{ position: 'relative' }}>
      <Paper withBorder radius="md" p={8} h="100%"
        style={{
          display: 'flex', flexDirection: 'column', gap: 6,
          borderColor: here ? 'var(--mantine-color-blue-6)' : undefined,
          borderWidth: here ? 2 : undefined,
        }}>
        <UnstyledButton onClick={onClick} disabled={!filled} style={{ cursor: filled ? 'pointer' : 'default', opacity: filled ? 1 : 0.5 }}>
          <Text size="sm" fw={700} lh={1.2}>{title}</Text>
          <Text size="xs" c="dimmed" mb={4}>{sub}</Text>
          {children}
        </UnstyledButton>
        {button}
      </Paper>
      {here && <Badge size="xs" variant="light" style={{ alignSelf: 'center' }}>you are here</Badge>}
      {arrow && (
        <Box visibleFrom="lg" c="dimmed" fz="lg" style={{ position: 'absolute', right: -18, top: 40 }}>→</Box>
      )}
    </Stack>
  )
}

function Line({ children, dim, warn }: { children: ReactNode; dim?: boolean; warn?: boolean }) {
  return <Text size="xs" c={warn ? 'orange' : dim ? 'dimmed' : undefined} fw={warn ? 700 : undefined} lh={1.35}>{children}</Text>
}
