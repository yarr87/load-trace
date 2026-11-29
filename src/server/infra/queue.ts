// Stand-in for SQS: an in-memory list, processed in order.
// Like S3 -> SQS notifications, a message only carries the raw record's key.
// No retries, visibility timeout or dead-letter queue.

// Kept on globalThis so messages survive dev-server reloads between Load and Process.
const g = globalThis as unknown as { __queue?: { rawKey: string }[] }
const messages = () => (g.__queue ??= [])

export function send(rawKey: string) {
  messages().push({ rawKey })
}

export function drain(handler: (rawKey: string) => void) {
  while (messages().length > 0) {
    handler(messages().shift()!.rawKey)
  }
}

export function size() {
  return messages().length
}

export function reset() {
  messages().length = 0
}
