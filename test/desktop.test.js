import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import {
  installed,
  downloadModel,
  parseRepo,
  inspectRepo,
  importModel,
} from '../desktop/library.js'

test('accepts a Hub repo plus an optional quantization and rejects untrusted locations', () => {
  assert.deepEqual(parseRepo('https://huggingface.co/Qwen/Qwen2.5-GGUF:Q4_K_M'), {
    repo: 'Qwen/Qwen2.5-GGUF',
    tag: 'Q4_K_M',
  })
  for (const s of [
    'https://example.com/owner/model',
    'user/../file',
    'user/model?secret',
    'user/a/b',
  ])
    assert.throws(() => parseRepo(s))
})

test('only installs the selected revision after byte count and checksum verification', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'folio-test-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const bytes = Buffer.from('GGUF test fixture')
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  const sha = 'e'.repeat(40)
  const signal = AbortSignal.timeout(5000)
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === 'https://huggingface.co/api/models/org/test?blobs=true')
      return Response.json({
        sha,
        siblings: [
          '../unsafe.gguf',
          'ok.gguf',
          'bad.gguf',
          'mmproj-x.gguf',
          'x-00001-of-00002.gguf',
        ].map((rfilename) => ({ rfilename, size: bytes.length, lfs: { sha256 } })),
      })
    assert.ok(url.startsWith('https://huggingface.co/org/test/resolve/' + sha + '/'))
    return new Response(url.endsWith('bad.gguf') ? Buffer.from('GGUF bad! fixture') : bytes)
  })
  const catalog = await inspectRepo('org/test', signal)
  assert.equal(catalog.files.length, 2)
  await assert.rejects(
    downloadModel(folder, catalog, 'bad.gguf', () => {}, signal),
    /integrity/,
  )
  assert.deepEqual(await readdir(folder), [])
  await downloadModel(folder, catalog, 'ok.gguf', () => {}, signal)
  assert.deepEqual(await installed(folder), ['ok.gguf'])
  await assert.rejects(
    downloadModel(folder, catalog, 'ok.gguf', () => {}, signal),
    /already installed/,
  )
  await assert.rejects(downloadModel(folder, catalog, '../unsafe.gguf', () => {}, signal))
  const local = join(folder, 'source')
  await writeFile(local, 'not a model')
  await assert.rejects(importModel(folder, local))
})
