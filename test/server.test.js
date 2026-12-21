import test from 'node:test'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

test('serves local assets and rejects untrusted requests before reaching Ollama', async (t) => {
  const port = 31000 + (process.pid % 20000)
  const origin = 'http://127.0.0.1:' + port
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port) },
  })
  t.after(() => server.kill())
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) })
  const get = (path) => fetch(origin + path)
  for (const path of ['/', '/app.js', '/sample.pdf', '/pdfjs/build/pdf.worker.min.mjs']) {
    const response = await get(path)
    assert.equal(response.status, 200)
    await response.body.cancel()
  }
  for (const path of ['/server.js', '/.git/config', '/pdfjs/package.json', '/api/pull'])
    assert.equal((await get(path)).status, 404)
  const post = (from, model) =>
    fetch(origin + '/api/pull', {
      method: 'POST',
      headers: { origin: from, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    })
  assert.equal((await post('https://example.com', 'bad')).status, 403)
  assert.equal((await post(origin, 'https://bad.example/owner/model')).status, 400)
})

test('passes only the normalized repository to Ollama and streams download progress', async (t) => {
  const port = 32000 + (process.pid % 20000)
  const origin = 'http://127.0.0.1:' + port
  // The mock runs only in the child process. No registry access or model writes.
  const mock = `
    import assert from 'node:assert/strict'
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'http://127.0.0.1:11434/api/pull')
      assert.deepEqual(JSON.parse(options.body), {model:'hf.co/Qwen/Qwen2.5-3B-Instruct-GGUF:Q4_K_M',stream:true})
      return new Response('{"status":"pulling","completed":1,"total":2}\\n{"status":"success"}\\n')
    }
  `
  const server = spawn(
    process.execPath,
    ['--import', 'data:text/javascript,' + encodeURIComponent(mock), 'server.js'],
    { env: { ...process.env, PORT: String(port) } },
  )
  t.after(() => server.kill())
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) })
  const response = await fetch(origin + '/api/pull', {
    method: 'POST',
    headers: { origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF:Q4_K_M',
      ignored: 'other data',
    }),
  })
  assert.equal(response.status, 200)
  assert.deepEqual((await response.text()).trim().split('\n').map(JSON.parse), [
    { status: 'pulling', completed: 1, total: 2 },
    { status: 'success' },
  ])
})
