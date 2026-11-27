// Known problems for the current run: data health at snapshot time, plus what happened after.
import { Anchor, Drawer, Group, Paper, Stack, Text } from '@mantine/core'
import type { RunView } from '../shared/types'

const COLOR = { quarantined: 'orange', stale: 'orange', withheld: 'red', overridden: 'yellow', waiting: 'gray' } as const

interface Props {
  opened: boolean
  onClose: () => void
  view: RunView
  onOpenLoad: (loadId: string) => void
  onOpenRecord: (link: string) => void
}

export function ProblemsDrawer({ opened, onClose, view, onOpenLoad, onOpenRecord }: Props) {
  return (
    <Drawer opened={opened} onClose={onClose} position="right" size="md" title={<b>{view.run ? `Problems in plan ${view.run.id}` : 'Problems so far'}</b>}>
      <Stack gap="sm">
        {view.problems.length === 0 && <Text c="dimmed">No known problems in this run.</Text>}
        {view.problems.map((p, i) => (
          <Paper key={i} withBorder p="sm" style={{ borderLeft: `3px solid var(--mantine-color-${COLOR[p.kind]}-6)` }}>
            <Text fw={600} size="sm">{p.title}</Text>
            <Text size="sm" c="dimmed">{p.detail}</Text>
            <Group gap="md" mt={4}>
              {p.link && (
                <Anchor component="button" size="xs" ff="monospace" onClick={() => onOpenRecord(p.link!)}>{p.link}</Anchor>
              )}
              {p.loadIds.map((id) => (
                <Anchor key={id} component="button" size="xs" onClick={() => onOpenLoad(id)}>open {id} trace →</Anchor>
              ))}
            </Group>
          </Paper>
        ))}
      </Stack>
    </Drawer>
  )
}
