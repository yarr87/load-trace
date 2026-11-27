// Where each load is: one row per load, its recommendation, the planner's pick, how far it
// has got, and Accept / Change / Reject. Click a row to investigate it.
import { Badge, Box, Button, Group, Menu, Paper, Stack, Table, Text } from '@mantine/core'
import { STEPS, type PlanRow, type RunView } from '../shared/types'
import { fmtAge, fmtDateTime } from './format'

type Action = 'accepted' | 'changed' | 'rejected'

interface Props {
  view: RunView
  busy: string | null
  selected: string | null
  onOpen: (loadId: string) => void
  onDecide: (loadId: string, action: Action, truckId?: string) => void
}

export function PlanTable({ view, busy, selected, onOpen, onDecide }: Props) {
  if (view.rows.length === 0) {
    return <Paper withBorder radius="md" p="lg"><Text c="dimmed">No loads yet. Press ② Process to turn the loaded records into loads.</Text></Paper>
  }
  return (
    <Paper withBorder radius="md">
      <Table.ScrollContainer minWidth={900}>
      <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Load</Table.Th>
            <Table.Th>Lane</Table.Th>
            <Table.Th>Recommended</Table.Th>
            <Table.Th>Planner's pick</Table.Th>
            <Table.Th>Progress</Table.Th>
            <Table.Th>Planner</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {view.rows.map((row) => (
            <Table.Tr key={row.loadId} onClick={() => onOpen(row.loadId)}
              style={{ cursor: 'pointer', background: row.loadId === selected ? 'var(--mantine-primary-color-light)' : undefined }}>
              <Table.Td>
                <Text ff="monospace" fw={600}>{row.loadId}</Text>
                <Text size="xs" c="dimmed">pickup {fmtDateTime(row.pickupAt)}</Text>
              </Table.Td>
              <Table.Td>
                {row.lane}
                <Text size="xs" c="dimmed">needs {row.equipment ?? 'any equipment'}</Text>
              </Table.Td>
              <Table.Td>
                {row.recTruck ?? '—'}
                {row.recMiles !== null && <Text size="xs" c="dimmed">{row.recMiles} mi away · {row.recEquipment ?? 'equipment unknown'}</Text>}              </Table.Td>
              <Table.Td>
                {row.pickTruck ?? '—'}
                {row.decision === 'changed' && <Badge ml="xs" size="sm" variant="light">changed</Badge>}
              </Table.Td>
              <Table.Td><Progress p={row.progress} /></Table.Td>
              <Table.Td onClick={(e) => e.stopPropagation()}>
                {row.decision ? (
                  <Text size="sm" c="dimmed" tt="capitalize">{row.decision}</Text>
                ) : row.recTruck && view.run?.status === 'ok' ? (
                  <Actions row={row} view={view} busy={busy} onDecide={onDecide} />
                ) : null}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
      </Table.ScrollContainer>
    </Paper>
  )
}

// "overridden" is yellow, not red: someone changed it in the TMS, which isn't our failure.
const END_COLOR = { ok: 'teal', fail: 'red', current: 'blue', waiting: 'gray', overridden: 'yellow' } as const

function Progress({ p }: { p: PlanRow['progress'] }) {
  const color = p.warnAt !== null && p.end === 'ok' ? 'orange' : END_COLOR[p.end]
  return (
    <Stack gap={4}>
      <Group gap={3} wrap="nowrap">
        {STEPS.map((step, i) => {
          let bg = 'var(--mantine-color-default-border)'
          if (i <= p.reached) bg = 'var(--mantine-color-teal-6)'
          if (i === p.warnAt) bg = 'var(--mantine-color-orange-6)'
          if (i === p.reached && p.end !== 'ok') bg = `var(--mantine-color-${END_COLOR[p.end]}-6)`
          return <Box key={step} title={step} w={18} h={6} style={{ borderRadius: 3, background: bg }} />
        })}
      </Group>
      <Text size="xs" fw={600} c={color}>
        {p.end === 'fail' ? '✕ ' : p.end === 'overridden' ? '↺ ' : p.warnAt !== null ? '⚠ ' : ''}
        {p.label}
        {p.warnAt !== null && ` · warning at ${STEPS[p.warnAt]}`}
      </Text>
    </Stack>
  )
}

function Actions({ row, view, busy, onDecide }: { row: PlanRow; view: RunView; busy: string | null; onDecide: Props['onDecide'] }) {
  const loading = busy === `decide-${row.loadId}`
  return (
    <Group gap={6} wrap="nowrap">
      <Button size="compact-sm" color="teal" variant="light" loading={loading} onClick={() => onDecide(row.loadId, 'accepted')}>
        Accept
      </Button>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Button size="compact-sm" variant="default" disabled={loading}>Change ▾</Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Send a different truck</Menu.Label>
          {/* Not the recommended truck itself; trucks already on another load are flagged. */}
          {view.trucks.filter((t) => t.id !== row.recTruckId).map((t) => (
            <Menu.Item key={t.id} onClick={() => onDecide(row.loadId, 'changed', t.id)}>
              {t.label} <Text span size="xs" c="dimmed">· {t.equipment ?? 'equipment unknown'} · position {fmtAge(t.positionAgeMin)} old</Text>
              {t.onLoad && <Text span size="xs" c="orange"> · already on {t.onLoad}</Text>}
            </Menu.Item>
          ))}
        </Menu.Dropdown>
      </Menu>
      <Button size="compact-sm" color="red" variant="subtle" disabled={loading} onClick={() => onDecide(row.loadId, 'rejected')}>
        Reject
      </Button>
    </Group>
  )
}
