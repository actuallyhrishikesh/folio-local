import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chatRequest } from '../models.js'
import { verify } from '../public/reading.js'

async function freePort() {
  const server = createServer()
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port
      server.close(() => resolve(port))
    })
  })
}

export class Engine {
  constructor(folder) {
    this.folder = folder
  }
  stop() {
    const handle = this.handle
    this.handle = null
    if (handle && handle.child.exitCode === null) handle.child.kill('SIGKILL')
  }

  async start(path, signal, cpu = false) {
    if (this.handle?.path === path && this.handle.ready) return this.handle
    this.stop()
    const port = await freePort()
    signal.throwIfAborted()
    const url = 'http://127.0.0.1:' + port + '/v1/'
    const key = randomBytes(32).toString('hex')
    const alias = randomBytes(16).toString('hex')
    const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
    const binary = join(
      this.folder,
      process.platform === 'win32' ? 'llama-server.exe' : 'llama-server',
    )
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith('LLAMA_')),
    )
    env.LLAMA_API_KEY = key
    if (process.platform === 'linux') env.LD_LIBRARY_PATH = this.folder
    const child = spawn(
      binary,
      [
        '--model',
        path,
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--alias',
        alias,
        '--ctx-size',
        '4096',
        '--parallel',
        '1',
        '--offline',
        '--no-webui',
        '--no-mmproj',
        '--no-warmup',
        '--log-disable',
        ...(cpu ? ['--device', 'none', '-ngl', '0'] : []),
      ],
      { cwd: this.folder, windowsHide: true, env, stdio: 'ignore' },
    )
    const state = { child, path, headers, url, alias, ready: false }
    this.handle = state
    const exited = () => {
      if (this.handle === state) this.handle = null
    }
    child.on('error', exited)
    child.on('exit', exited)
    const until = Date.now() + 180000
    try {
      while (Date.now() < until) {
        if (this.handle !== state && !cpu && process.platform === 'darwin' && !signal.aborted)
          return this.start(path, signal, true)
        if (this.handle !== state)
          throw new Error('Could not load this GGUF. Check the model format and available memory.')
        await delay(250, undefined, { signal })
        try {
          const response = await fetch(url + 'models', {
            headers,
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(2000)]),
          })
          if (response.ok && (await response.json()).data?.some((m) => m.id === alias)) {
            state.ready = true
            return state
          }
        } catch {
          signal.throwIfAborted()
        }
      }
      throw new Error('The model took too long to start. Try a smaller GGUF.')
    } finally {
      if (!state.ready && this.handle === state) this.stop()
    }
  }
  async answer(path, data, signal) {
    if (
      !Array.isArray(data.sources) ||
      !data.sources.length ||
      data.sources.length > 5 ||
      data.sources.some(
        (s) => typeof s.text !== 'string' || s.text.length > 1600 || !Number.isSafeInteger(s.page),
      ) ||
      typeof data.question !== 'string' ||
      data.question.length > 1000 ||
      (data.previous?.length || 0) > 900
    )
      throw new Error('Invalid question or excerpts.')
    const { url, headers, alias } = await this.start(path, signal)
    const { messages, options, format } = chatRequest(data)
    if (data.quiz) format.properties.evidence.minItems = 1
    const response = await fetch(url + 'chat/completions', {
      method: 'POST',
      headers,
      signal,
      redirect: 'error',
      body: JSON.stringify({
        model: alias,
        messages,
        temperature: options.temperature,
        max_tokens: options.num_predict,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'reading', strict: true, schema: format },
        },
      }),
    })
    if (!response.ok)
      throw new Error(
        'The model could not process this question. Try a shorter selection or another chat model.',
      )
    const content = (await response.json()).choices?.[0]?.message?.content
    let reply
    try {
      reply = JSON.parse(content)
    } catch {
      throw new Error('Incomplete reply. Try a shorter question or another chat model.')
    }
    const evidence = verify(data.sources, Array.isArray(reply?.evidence) ? reply.evidence : [])
    const field = data.quiz ? 'question' : 'answer'
    if (!evidence.length || typeof reply?.[field] !== 'string' || !reply[field].trim())
      return { unverified: true }
    return { [field]: reply[field], evidence }
  }
}
