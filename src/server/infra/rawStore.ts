// Stand-in for S3: raw payloads and run snapshots as JSON files under data/.
// Files are written once and never changed.
import fs from 'node:fs'
import path from 'node:path'
import type { RawEnvelope } from '../../shared/types'

const ROOT = path.resolve('data')
const g = globalThis as unknown as { __rawSeq?: number } // survives dev-server reloads

export function reset() {
  fs.rmSync(path.join(ROOT, 'raw'), { recursive: true, force: true })
  fs.rmSync(path.join(ROOT, 'snapshots'), { recursive: true, force: true })
  g.__rawSeq = 0
}

// Returns the key, e.g. "eld/007-ping.json"
export function putRaw(envelope: RawEnvelope): string {
  g.__rawSeq = (g.__rawSeq ?? 0) + 1
  const key = `${envelope.source}/${String(g.__rawSeq).padStart(3, '0')}-${envelope.kind}.json`
  write(path.join(ROOT, 'raw', key), envelope)
  return key
}

export function getRaw(key: string): RawEnvelope {
  if (!/^[a-z]+\/[\w-]+\.json$/.test(key)) throw new Error(`Bad raw key: ${key}`)
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'raw', key), 'utf8'))
}

// All raw keys, in the order they were received.
export function listRaw(): string[] {
  const dir = path.join(ROOT, 'raw')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).flatMap((source) => fs.readdirSync(path.join(dir, source)).map((f) => `${source}/${f}`))
    .sort((a, b) => a.split('/')[1].localeCompare(b.split('/')[1]))
}

export function putSnapshot(runId: string, snapshot: unknown) {
  write(path.join(ROOT, 'snapshots', `${runId}.json`), snapshot)
}

export function getSnapshot(runId: string): any {
  if (!/^r-[\w-]+$/.test(runId)) throw new Error(`Bad run id: ${runId}`)
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'snapshots', `${runId}.json`), 'utf8'))
}

function write(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(data, null, 2))
}
