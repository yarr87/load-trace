// Shows a raw record, snapshot, or database row that a trace event links to.
import { useEffect, useState } from 'react'
import { Code, Loader, Modal } from '@mantine/core'
import { getRecord } from '../server/api'

export function RecordModal({ link, onClose }: { link: string | null; onClose: () => void }) {
  const [text, setText] = useState<string | null>(null)

  useEffect(() => {
    setText(null)
    if (link) getRecord({ data: { link } }).then(setText).catch((e) => setText(String(e)))
  }, [link])

  return (
    <Modal opened={!!link} onClose={onClose} size="xl" title={<code>{link}</code>}>
      {text === null ? <Loader size="sm" /> : <Code block>{text}</Code>}
    </Modal>
  )
}
