// Incoming records: every raw record the connectors saved, and what the normalizer did with it.
import { useEffect, useState } from 'react'
import { Anchor, Badge, Paper, Table, Text } from '@mantine/core'
import { getRecords } from '../server/api'
import type { RecordRow, RunView } from '../shared/types'
import { fmtAge } from './format'

const SOURCE_COLOR: Record<string, string> = { tms: 'blue', eld: 'teal', edi: 'grape' }
const STATUS_COLOR = { queued: 'dimmed', ok: 'teal', ignored: 'dimmed', quarantined: 'orange' } as const

export function RecordsTable({ view, onOpenRecord }: { view: RunView; onOpenRecord: (link: string) => void }) {
  const [rows, setRows] = useState<RecordRow[]>([])
  useEffect(() => { getRecords().then(setRows) }, [view])
  const now = Date.now()

  return (
    <Paper withBorder radius="md" style={{ maxHeight: 640, overflow: 'auto' }}>
      <Table verticalSpacing={6} horizontalSpacing="sm" stickyHeader>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>From</Table.Th>
            <Table.Th>Type</Table.Th>
            <Table.Th>Partner ID</Table.Th>
            <Table.Th>Happened</Table.Th>
            <Table.Th>Raw record</Table.Th>
            <Table.Th>Result</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => (
            <Table.Tr key={r.rawKey}>
              <Table.Td><Badge size="sm" variant="light" color={SOURCE_COLOR[r.source]}>{r.source.toUpperCase()}</Badge></Table.Td>
              <Table.Td><Text size="sm">{r.kind}</Text></Table.Td>
              <Table.Td><Text size="sm" ff="monospace">{r.partnerRef}</Text></Table.Td>
              <Table.Td>
                <Text size="sm" c="dimmed">{fmtAge(Math.round((now - Date.parse(r.eventTime)) / 60_000))} ago</Text>              </Table.Td>
              <Table.Td>
                <Anchor component="button" size="xs" ff="monospace" onClick={() => onOpenRecord(`raw:${r.rawKey}`)}>{r.rawKey}</Anchor>
              </Table.Td>
              <Table.Td>
                <Text size="sm" c={STATUS_COLOR[r.status]} fw={r.status === 'quarantined' ? 700 : undefined}>
                  {r.status === 'quarantined' ? '⚠ ' : r.status === 'ok' ? '✓ ' : ''}{r.result}
                </Text>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  )
}
