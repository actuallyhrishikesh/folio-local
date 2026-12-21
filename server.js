import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { once } from 'node:events'
import { chatRequest, localChat, pullName } from './models.js'
import { verify } from './public/reading.js'

const port = Number(process.env.PORT || 4177)
const host = '127.0.0.1'
const assets = new Set([
  '/index.html',
  '/style.css',
  '/app.js',
  '/reading.js',
  '/sample.pdf',
  '/mark.svg',
])
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.pdf': 'application/pdf',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
}
class Problem extends Error {}

async function ollama(route, data, signal) {
  let response
  try {
    response = await fetch('http://127.0.0.1:11434/api/' + route, {
      method: data ? 'POST' : 'GET',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
  } catch {
    throw new Problem('Start Ollama on this computer, then refresh the model list.')
  }
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Problem(error.error || 'Ollama could not complete the request.')
  }
  return response
}

async function installed(signal) {
  const { models } = await (await ollama('tags', undefined, signal)).json()
  return models.filter(localChat).map((m) => m.name)
}

async function ask(data, signal) {
  const { model, question, sources, previous, quiz } = data
  if (
    typeof question !== 'string' ||
    question.length > 1000 ||
    !Array.isArray(sources) ||
    !sources.length ||
    sources.length > 5 ||
    sources.some(
      (s) =>
        !Number.isSafeInteger(s?.page) ||
        s.page < 1 ||
        typeof s.text !== 'string' ||
        s.text.length > 1600,
    ) ||
    (previous != null && (typeof previous !== 'string' || previous.length > 900))
  ) {
    throw new Problem('Invalid question or excerpts.')
  }
  if (!(await installed(signal)).includes(model))
    throw new Problem('Choose an installed local chat model.')
  const info = await (await ollama('show', { model }, signal)).json()
  if (!localChat({ ...info, name: model })) throw new Problem('Choose a local GGUF chat model.')
  const payload = chatRequest({ model, question, sources, previous, quiz: quiz === true })
  const result = await (await ollama('chat', payload, signal)).json()
  let reply
  try {
    reply = JSON.parse(result.message.content)
  } catch {
    throw new Problem(
      'Incomplete model response. Try a shorter question or a different chat model.',
    )
  }
  const evidence = verify(sources, Array.isArray(reply?.evidence) ? reply.evidence : [])
  if (!evidence.length || !(quiz ? reply?.question : reply?.answer)?.trim()) {
    return { unverified: true }
  }
  return {
    answer: quiz ? undefined : reply.answer,
    question: quiz ? reply.question : undefined,
    evidence,
  }
}

async function serve(req, res) {
  const { url, headers, method } = req
  const allowed = [host + ':' + port, 'localhost:' + port]
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; font-src 'self' data: blob:; img-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  )
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  const send = (value, status = 200) => {
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(value))
  }
  if (
    !allowed.includes(headers.host) ||
    (headers.origin && headers.origin !== 'http://' + headers.host)
  ) {
    return send({ error: 'Local requests only.' }, 403)
  }
  const abort = new AbortController()
  res.on('close', () => abort.abort())
  const { signal } = abort
  try {
    if (method === 'GET') {
      if (url === '/api/models') return send(await installed(signal))
      const path = url === '/' ? '/index.html' : url
      let file
      if (assets.has(path)) file = './public' + path
      if (
        /^\/pdfjs\/(build\/(pdf|pdf\.worker|pdf\.renderer)\.min\.mjs|(cmaps|standard_fonts|wasm|iccs)\/[\w-][\w.-]*)$/.test(
          path,
        )
      ) {
        file = './node_modules/pdfjs-dist/' + path.slice(7)
      }
      if (!file) return send({}, 404)
      const body = await readFile(new URL(file, import.meta.url))
      res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream' })
      return res.end(body)
    }
    if (
      method !== 'POST' ||
      headers.origin !== 'http://' + headers.host ||
      headers['content-type'] !== 'application/json'
    ) {
      return send({}, 403)
    }
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 30000) return send({}, 413)
    }
    const data = JSON.parse(body)
    if (url === '/api/ask') return send(await ask(data, signal))
    if (url === '/api/pull') {
      const model = pullName(data.model)
      if (!model)
        throw new Problem(
          'Enter a Hugging Face owner/repository with an optional quantization tag.',
        )
      const stream = await ollama('pull', { model, stream: true }, signal)
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' })
      for await (const chunk of stream.body) {
        if (!res.write(chunk)) await once(res, 'drain', { signal })
      }
      return res.end()
    }
    send({}, 404)
  } catch (e) {
    if (res.headersSent || signal.aborted) return res.end()
    if (e.code === 'ENOENT') return send({}, 404)
    send(
      { error: e instanceof Problem ? e.message : 'Request failed. Check Ollama and try again.' },
      400,
    )
  }
}

createServer(serve).listen(port, host, () => console.log('Open http://' + host + ':' + port))
