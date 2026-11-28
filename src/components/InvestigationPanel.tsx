// The investigation for one load: the verdict first, then the data the engine saw and the
// raw record each piece came from, then what we sent and what the TMS showed, then the
// full trace. Opens by itself when a planner changes or rejects a recommendation.
import { useEffect, useState } from 'react'
import { Accordion, Alert, Anchor, Badge, Button, Group, Loader, Paper, Stack, Table, Text, Timeline, Title } from '@mantine/core'
import { investigate, rerunEngine } from '../server/api'
import type { InputCheck, Investigation, RerunResult, RunView } from '../shared/types'
import { fmtAge, fmtTime } from './format'

const VERDICT_COLOR = { input: 'orange', overridden: 'yellow', engine: 'blue', none: 'teal' } as const
const TRACE_COLOR = { ok: 'teal', warn: 'orange', fail: 'red', pending: 'gray' } as const
const SEND_COLOR = { sent: 'gray', waiting: 'gray', confirmed: 'teal', overridden: 'yellow' } as const

interface Props {
  loadId: string | null
  view: RunView // refetch when anything changes
  onOpenRecord: (link: string) => void
}

export function InvestigationPanel({ loadId, view, onOpenRecord }: Props) {
  const [inv, setInv] = useState<Investigation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [rerun, setRerun] = useState<RerunResult | null>(null)
  const [rerunning, setRerunning] = useState(false)

  // Load the investigation. If the selection changes before the answer arrives, ignore the
  // old answer, so the panel never shows a different load than the one selected.
  useEffect(() => {
    let current = true
    setRerun(null)
    setError(null)
    if (!loadId) { setInv(null); return }
    if (inv?.loadId !== loadId) setInv(null)
    investigate({ data: { loadId } })
      .then((result) => { if (current) setInv(result) })
      .catch((e) => { if (current) setError(e instanceof Error ? e.message : String(e)) })
    return () => { current = false }
  }, [loadId, view])

  const link = (l: string | null) => l && (
    <Anchor component="button" size="xs" ff="monospace" onClick={() => onOpenRecord(l)}>{l.replace(/^(raw|row):/, '')}</Anchor>
  )

  if (!loadId) {
    return (
      <Paper withBorder radius="md" p="lg">
        <Text fw={600}>Investigate a load</Text>
        <Text size="sm" c="dimmed" mt={4}>
          Click a load to see where its data came from. When a planner changes or rejects a recommendation,
          that load's investigation opens here: what the engine saw, which raw record each piece came from,
          and where the problem started.
        </Text>
      </Paper>
    )
  }
  if (error) return <Alert color="red" title={`Couldn't load the investigation for ${loadId}`}>{error}</Alert>
  if (!inv || inv.loadId !== loadId) return <Paper withBorder radius="md" p="lg"><Loader size="sm" /></Paper>

  const v = inv.verdict
  return (
    <Paper withBorder radius="md" p="md">
      <Stack gap="md">
        <div>
          <Title order={4}>{inv.loadId} · {inv.lane}</Title>
          <Text size="sm">{inv.decision}</Text>
          {inv.run && <Text size="xs" c="dimmed">Plan {inv.run.id} · {inv.run.modelVersion} · made at {fmtTime(inv.run.createdAt)}</Text>}
        </div>

        <Alert color={VERDICT_COLOR[v.kind]} title={v.title} variant="light">
          <Stack gap={6}>
            <Text size="sm">{v.text}</Text>
            {v.startAt && <Group gap={6}><Text size="sm" fw={600}>Start here:</Text>{link(v.startAt)}</Group>}
            {(v.kind === 'engine' || v.kind === 'none') && inv.run && (
              <Group gap="sm">
                <Button size="compact-sm" variant="light" loading={rerunning} onClick={async () => {
                  setRerunning(true)
                  try {
                    setRerun(await rerunEngine({ data: { loadId: inv.loadId } }))
                    setInv(await investigate({ data: { loadId: inv.loadId } })) // the re-run adds a trace event
                  } finally { setRerunning(false) }
                }}>
                  Re-run {inv.run.modelVersion} on snapshot {inv.run.id}
                </Button>
              </Group>
            )}
            {rerun && (
              <Text size="sm" fw={600}>
                {!rerun.sameModel && `Note: the engine is now ${rerun.modelVersion}, not the version that made this plan. `}
                Re-run gives {rerun.truck ?? 'no truck'}{rerun.miles !== null && ` (${rerun.miles} mi)`}:{' '}
                {rerun.sameAsBefore
                  ? 'same as before. The engine reproduces its answer from this data, so the problem is in its logic, not the data.'
                  : 'different from before. The same data gives a different answer; look at what changed in the engine.'}
              </Text>
            )}
          </Stack>
        </Alert>

        {inv.inputs.length > 0 && (
          <div>
            <Text fw={600} size="sm">What the engine saw, and where it came from</Text>
            <Text size="xs" c="dimmed" mb={6}>From snapshot {inv.run?.id}. Ages are as of when the plan was made.</Text>
            <Stack gap="xs">{inv.inputs.map((i) => <InputCard key={i.role + i.subject} input={i} link={link} />)}</Stack>
          </div>
        )}

        {inv.output && (
          <div>
            <Text fw={600} size="sm" mb={4}>What we sent</Text>
            <Paper withBorder p="sm" style={{ borderLeft: `3px solid var(--mantine-color-${SEND_COLOR[inv.output.result]}-6)` }}>
              <Group gap={6}><Text size="sm">Sent {inv.output.sent} to the TMS at {fmtTime(inv.output.sentAt)}</Text>{link(inv.output.sentLink)}</Group>
              {inv.output.readBack
                ? <Group gap={6}><Text size="sm">Read back: TMS shows <b>{inv.output.readBack.truck}</b></Text>{link(inv.output.readBack.link)}</Group>
                : <Text size="sm" c="dimmed">Not read back yet. Press ④ Read back from TMS.</Text>}
              <Badge mt={4} variant="light" color={SEND_COLOR[inv.output.result]}>{inv.output.result}</Badge>
            </Paper>
          </div>
        )}

        <Accordion variant="contained">
          <Accordion.Item value="trace">
            <Accordion.Control><Text size="sm" fw={600}>Full trace ({inv.timeline.length} events)</Text></Accordion.Control>
            <Accordion.Panel>
              <Timeline bulletSize={12} lineWidth={2} active={inv.timeline.length}>
                {inv.timeline.map((e) => (
                  <Timeline.Item key={e.id} color={TRACE_COLOR[e.status]}
                    title={<Text size="sm" fw={600} c={e.status === 'ok' ? undefined : TRACE_COLOR[e.status]}>{e.step.replace('_', ' ')}</Text>}>
                    <Text size="xs" c="dimmed">{fmtTime(e.at)}</Text>
                    <Text size="sm">{e.detail}</Text>
                    {link(e.link)}
                  </Timeline.Item>
                ))}
              </Timeline>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Stack>
    </Paper>
  )
}

function InputCard({ input: i, link }: { input: InputCheck; link: (l: string | null) => React.ReactNode }) {
  return (
    <Paper withBorder p="sm" style={{ borderLeft: `3px solid var(--mantine-color-${i.ok ? 'teal' : 'orange'}-6)` }}>
      <Group gap="xs" mb={4}>
        <Badge size="sm" variant="light" color={i.ok ? 'gray' : 'orange'}>{i.role}</Badge>
        <Text size="sm" fw={600}>{i.subject}</Text>
        <Text size="sm" c={i.ok ? 'teal' : 'orange'} fw={600}>{i.ok ? '✓' : '⚠'}</Text>
      </Group>
      <Table withRowBorders={false} verticalSpacing={2} horizontalSpacing={6}>
        <Table.Tbody>
          {i.facts.map((f) => (
            <Table.Tr key={f.label}>
              <Table.Td w={130}><Text size="xs" c="dimmed">{f.label}</Text></Table.Td>
              <Table.Td>
                <Text size="sm">{f.value}</Text>
                <Group gap={6}>
                  {link(f.link)}
                  {f.ageMin !== null && (
                    <Text size="xs" c={f.stale ? 'orange' : 'dimmed'} fw={f.stale ? 700 : undefined}>{fmtAge(f.ageMin)} old{f.stale && ' · stale'}</Text>
                  )}
                  {f.ageMin === null && f.stale && <Text size="xs" c="orange" fw={700}>missing</Text>}
                </Group>
                {f.now && (
                  <Group gap={6}><Text size="xs">Now: {f.now.value}</Text>{link(f.now.link)}</Group>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      {i.notUsed.map((n) => (
        <Alert key={n.link} color="orange" variant="light" p={8} mt={6}>
          <Text size="xs" fw={700}>Newer data NOT used: {n.what}{n.ageMin !== null && `, ${fmtAge(n.ageMin)} old`}</Text>
          <Group gap={6}><Text size="xs">Quarantined: {n.reason}</Text>{link(n.link)}</Group>
        </Alert>
      ))}
    </Paper>
  )
}
