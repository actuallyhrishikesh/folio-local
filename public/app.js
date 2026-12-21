import { getDocument, GlobalWorkerOptions, TextLayer } from '/pdfjs/build/pdf.min.mjs'
import { clean, indexPage, retrieve } from './reading.js'

GlobalWorkerOptions.workerSrc = '/pdfjs/build/pdf.worker.min.mjs'
const $ = (id) => document.getElementById(id)
const make = (tag, text = '', cls = '') =>
  Object.assign(document.createElement(tag), { textContent: text, className: cls })
const post = (url, data, signal) =>
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal,
  })
let book,
  loading,
  page = 1,
  zoom = 1,
  renderId = 0,
  chunks = [],
  selection,
  pending,
  previous = '',
  quizHistory = ''
let ready = false,
  sample = true,
  highlight = '',
  noticeTimer
const narrow = matchMedia('(max-width:780px)')
const model = () => $('models').value

function notice(message, persist = false) {
  clearTimeout(noticeTimer)
  $('notice').textContent = message
  $('notice').hidden = !message
  if (!persist) noticeTimer = setTimeout(() => ($('notice').hidden = true), 5000)
}

function controls() {
  const busy = Boolean(pending)
  for (const id of ['summary', 'quiz', 'send', 'clear']) $(id).disabled = busy || !ready
  $('send').hidden = busy
  $('stop').hidden = !busy
  $('prev').disabled = !book || page <= 1
  $('next').disabled = !book || page >= book.numPages
  $('page').value = page
  $('total').textContent = book ? '/ ' + book.numPages : ''
  $('zoom').textContent = zoom === 1 ? 'Fit' : Math.round(zoom * 100) + '%'
  $('minus').disabled = zoom <= 0.5
  $('plus').disabled = zoom >= 3
  $('scope').options[1].textContent = 'Page ' + page + ' only'
  $('scope').hidden = Boolean(selection)
  $('scopeLabel').hidden = !selection
  $('selection').hidden = !selection
  $('selection').textContent = selection
    ? '×   Page ' + selection.page + ' · ' + selection.text
    : ''
  $('question').placeholder = selection ? 'Ask about this passage…' : 'Ask a question…'
  $('summaryLabel').textContent = selection ? 'Explain selection' : 'Summarize page'
}

function markQuote(layer, quote) {
  const spans = [...layer.querySelectorAll('span')].filter((s) => s.textContent.trim())
  const compact = (s) => s.replace(/\s/g, '')
  const needle = compact(quote)
  const start = spans
    .map((s) => compact(s.textContent))
    .join('')
    .indexOf(needle)
  if (start < 0) return
  let pos = 0
  for (const span of spans) {
    const end = pos + compact(span.textContent).length
    if (end > start && pos < start + needle.length) {
      const indices = Array.from(span.textContent.matchAll(/\S/g), (m) => m.index)
      const first = indices[Math.max(0, start - pos)]
      const last = indices[Math.min(end - pos, start + needle.length - pos) - 1] + 1
      const text = span.textContent
      const match = make('mark', text.slice(first, last), 'hit')
      span.replaceChildren(text.slice(0, first), match, text.slice(last))
    }
    pos = end
  }
  layer.querySelector('.hit')?.scrollIntoView({ block: 'center' })
}

async function render() {
  if (!book) return
  const id = ++renderId
  const viewer = $('viewer')
  try {
    const pdfPage = await book.getPage(page)
    if (id !== renderId) return
    const full = pdfPage.getViewport({ scale: 1 })
    const padding = parseFloat(getComputedStyle(viewer).paddingLeft) * 2
    const width = Math.min(800, viewer.clientWidth - padding)
    const scale = Math.min((width * zoom) / full.width, 7500 / full.height)
    const viewport = pdfPage.getViewport({ scale })
    const ratio = Math.min(
      window.devicePixelRatio || 1,
      2,
      Math.sqrt(12000000 / (viewport.width * viewport.height)),
    )
    const canvas = make('canvas')
    canvas.width = Math.floor(viewport.width * ratio)
    canvas.height = Math.floor(viewport.height * ratio)
    const layer = make('div', '', 'layer')
    layer.style.setProperty('--total-scale-factor', scale * pdfPage.userUnit)
    const text = new TextLayer({
      container: layer,
      viewport,
      textContentSource: pdfPage.streamTextContent(),
    })
    await Promise.all([
      pdfPage.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] }).promise,
      text.render(),
    ])
    if (id !== renderId) return
    $('sheet').style.width = viewport.width + 'px'
    $('sheet').replaceChildren(canvas, layer)
    viewer.scrollTo(0, 0)
    if (highlight) markQuote(layer, highlight)
  } catch (e) {
    if (id === renderId) {
      $('sheet').replaceChildren()
      notice('Could not display this page. Try a different PDF.', true)
      console.warn(e.name)
    }
  }
}

function go(n, quote = '') {
  if (!book) return
  page = Math.max(1, Math.min(Math.trunc(Number(n)) || page, book.numPages))
  selection = null
  highlight = quote
  controls()
  if (narrow.matches && quote) $('viewer').scrollIntoView()
  render()
}
$('prev').onclick = () => go(page - 1)
$('next').onclick = () => go(page + 1)
$('page').onchange = () => go($('page').value)
$('page').onkeydown = (e) => {
  if (e.key === 'Enter') e.target.blur()
}
$('viewer').onkeydown = (e) => {
  if (['ArrowLeft', 'ArrowRight'].includes(e.key)) {
    e.preventDefault()
    go(page + (e.key === 'ArrowLeft' ? -1 : 1))
  }
}
for (const [id, delta] of [
  ['plus', 0.25],
  ['minus', -0.25],
  ['zoom', 0],
]) {
  $(id).onclick = () => {
    zoom = delta ? zoom + delta : 1
    controls()
    render()
  }
}
let resizeTimer
new ResizeObserver(() => {
  clearTimeout(resizeTimer)
  resizeTimer = setTimeout(render, 120)
}).observe($('viewer'))

function clearChat() {
  previous = quizHistory = ''
  selection = null
  $('messages').replaceChildren()
  $('intro').hidden = false
  $('question').value = ''
  $('ideas').replaceChildren()
  const suggestions = sample
    ? [
        'How much cooler was the shaded route?',
        'Which route did commuters prefer?',
        'What could explain the difference besides shade?',
      ]
    : [
        'What are the main points?',
        'What evidence supports the main claim?',
        'What questions are left open?',
      ]
  for (const q of suggestions) {
    const button = make('button', q)
    button.onclick = () => ask(q, 'all')
    $('ideas').append(button)
  }
  controls()
}
$('clear').onclick = clearChat

async function openPDF(file) {
  if (file && !/\.pdf$/i.test(file.name)) return notice('Choose a PDF file.')
  const id = Symbol()
  loading = id
  pending?.abort()
  pending = null
  ready = false
  sample = !file
  renderId++
  book?.destroy()
  book = null
  chunks = []
  page = zoom = 1
  highlight = ''
  $('sheet').replaceChildren()
  $('filename').textContent = file?.name || 'The shade study.pdf'
  $('filename').title = $('filename').textContent
  $('demo').hidden = !sample
  $('scope').value = 'all'
  $('file').value = ''
  clearChat()
  notice('Opening PDF…', true)
  try {
    const source = file ? { data: await file.arrayBuffer() } : { url: '/sample.pdf' }
    const doc = await getDocument({
      ...source,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      iccUrl: '/pdfjs/iccs/',
    }).promise
    if (id !== loading) return doc.destroy()
    book = doc
    controls()
    render()
    let empty = 0
    for (let p = 1; p <= doc.numPages; p++) {
      if (id !== loading) return
      notice('Indexing page ' + p + ' of ' + doc.numPages + '…', true)
      const pdfPage = await doc.getPage(p)
      const content = await pdfPage.getTextContent()
      if (id !== loading) return
      const parts = indexPage(p, content.items.map((i) => i.str).join(' '))
      if (!parts.length) empty++
      chunks.push(...parts)
      if (p !== page) pdfPage.cleanup()
    }
    ready = chunks.length > 0
    if (!ready) notice('No readable text. Run OCR on the PDF first to ask questions.', true)
    else notice(empty ? empty + ' pages have no text and will be skipped.' : '')
    controls()
  } catch (e) {
    if (id !== loading) return
    notice(
      e.name === 'PasswordException'
        ? 'Open an unlocked copy of this PDF.'
        : 'Unable to read this PDF. Open another file.',
      true,
    )
  }
}
$('open').onclick = () => $('file').click()
$('file').onchange = (e) => {
  if (e.target.files[0]) openPDF(e.target.files[0])
  e.target.value = ''
}
window.ondragover = (e) => e.preventDefault()
window.ondrop = (e) => {
  e.preventDefault()
  if (e.dataTransfer.files[0]) openPDF(e.dataTransfer.files[0])
}
document.addEventListener('selectionchange', () => {
  const range = getSelection()
  if (
    !range.rangeCount ||
    !$('sheet').contains(range.anchorNode) ||
    !$('sheet').contains(range.focusNode)
  )
    return
  const text = clean(range.toString())
  if (text.length > 1600) {
    selection = null
    notice('Select a shorter passage, up to 1,600 characters.')
  } else selection = text ? { page, text } : null
  controls()
})
$('selection').onclick = () => {
  selection = null
  getSelection().removeAllRanges()
  controls()
}

function showAnswer(turn, reply) {
  if (reply.answer) turn.append(make('div', reply.answer, 'answer'))
  else turn.append(make('div', 'ANSWER FROM THE PDF', 'tag'))
  for (const { page, quote } of reply.evidence) {
    const cite = make('button', '“' + quote + '”', 'source')
    cite.prepend(make('span', 'Page ' + page + '  ↗'))
    cite.onclick = () => go(page, quote)
    turn.append(cite)
  }
}
function bottom() {
  $('thread').scrollTop = $('thread').scrollHeight
}
async function ask(raw, scope, quiz = false) {
  const question = raw.trim()
  if (!question || pending) return
  if (!ready) return notice('Open a PDF with readable text first.')
  if (!model()) {
    if (!quiz) $('question').value = raw
    return $('settings').showModal()
  }
  const onlyPage = scope === 'page' || quiz
  const context = quiz ? quizHistory : onlyPage || selection ? '' : previous
  const sources = selection
    ? [selection]
    : retrieve(chunks, question, { page, onlyPage, previous: context })
  if (!sources.length) return notice('No readable text on this page. Try another page.')
  const which = selection ? 'the selection on ' : ''
  const request = new AbortController()
  pending = request
  const label = quiz ? 'Quiz me on ' + which + 'page ' + page : question
  const turn = make('div', '', 'turn')
  const status = make('div', quiz ? 'Preparing a question…' : 'Reading excerpts…', 'tag')
  turn.append(make('div', label, 'ask'), status)
  $('intro').hidden = true
  $('messages').append(turn)
  if (!quiz) $('question').value = ''
  selection = null
  getSelection().removeAllRanges()
  controls()
  bottom()
  try {
    const payload = { model: model(), question, sources, previous: context, quiz }
    let reply
    if (window.folio) {
      request.signal.addEventListener('abort', () => window.folio.stop(), { once: true })
      reply = await window.folio.ask(payload)
      request.signal.throwIfAborted()
    } else {
      const response = await post('/api/ask', payload, request.signal)
      reply = await response.json()
    }
    if (reply.error) throw new Error(reply.error)
    if (reply.unverified) {
      status.textContent = 'NO MATCHING QUOTE'
      turn.append(
        make(
          'p',
          'I couldn’t verify an answer in these excerpts. Try selecting a specific passage or rephrasing your question.',
        ),
      )
    } else if (quiz) {
      quizHistory = reply.question.slice(0, 800)
      status.textContent = 'RECALL QUESTION'
      const reveal = make('button', 'Reveal answer', 'outline')
      turn.append(make('div', reply.question, 'answer'), reveal)
      reveal.onclick = () => {
        reveal.remove()
        showAnswer(turn, reply)
        bottom()
      }
    } else {
      previous = (question + ' ' + reply.answer).slice(0, 850)
      status.textContent = 'ANSWER'
      showAnswer(turn, reply)
    }
  } catch (e) {
    status.textContent = request.signal.aborted ? 'Stopped' : 'Could not answer'
    if (!request.signal.aborted) turn.append(make('p', e.message))
  } finally {
    if (pending === request) {
      pending = null
      controls()
      bottom()
    }
  }
}
$('composer').onsubmit = (e) => {
  e.preventDefault()
  ask($('question').value, $('scope').value)
}
$('question').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $('composer').requestSubmit()
  }
}
$('summary').onclick = () =>
  ask(
    selection
      ? 'Explain this passage in simple terms.'
      : 'Summarize this page in three short points.',
    'page',
  )
$('quiz').onclick = () => ask('Ask me one question about this passage.', 'page', true)
$('stop').onclick = () => pending?.abort()

function activeModel() {
  $('active').textContent = model() || 'Set up model'
  $('status').classList.toggle('ready', Boolean(model()))
  $('setup').hidden = Boolean(model())
}
if (location.protocol === 'folio:') {
  const { setupDesktop } = await import('./desktop.js')
  setupDesktop({ $, model, activeModel })
} else {
  async function refresh(prefer = model()) {
    $('modelState').textContent = 'Checking Ollama…'
    $('refresh').disabled = true
    try {
      const response = await fetch('/api/models')
      const list = await response.json()
      if (!Array.isArray(list)) throw new Error(list.error)
      $('models').replaceChildren(...list.map((name) => new Option(name, name)))
      const match =
        list.find((name) => name.toLowerCase() === prefer.toLowerCase()) ||
        list.find((name) => name === 'qwen2.5:3b')
      if (match) $('models').value = match
      $('modelState').textContent = list.length
        ? ''
        : 'No local GGUF chat models found. Download one below.'
    } catch (e) {
      $('models').replaceChildren()
      $('modelState').textContent = e.message
    } finally {
      activeModel()
      $('refresh').disabled = false
    }
  }
  $('models').onchange = activeModel
  $('refresh').onclick = () => refresh()
  $('modelBtn').onclick = $('setup').onclick = () => {
    $('settings').showModal()
    refresh()
  }
  $('close').onclick = () => $('settings').close()
  $('hf').onclick = () => ($('repo').value = 'hf.co/Qwen/Qwen2.5-3B-Instruct-GGUF:Q4_K_M')
  let download
  $('cancel').onclick = () => download?.abort()
  $('pull').onsubmit = async (e) => {
    e.preventDefault()
    if (download) return
    download = new AbortController()
    $('cancel').hidden = false
    for (const id of ['download', 'repo', 'hf']) $(id).disabled = true
    $('progress').textContent = 'Contacting the model registry…'
    const name = $('repo').value.trim()
    try {
      const response = await post('/api/pull', { model: name }, download.signal)
      if (!response.ok) throw new Error((await response.json()).error)
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = '',
        complete = false
      while (true) {
        const { value, done } = await reader.read()
        buffer += value || '\n'
        const lines = buffer.split('\n')
        buffer = lines.pop()
        for (const line of lines) {
          if (!line.trim()) continue
          const row = JSON.parse(line)
          if (row.error) throw new Error(row.error)
          $('progress').textContent =
            row.status +
            (row.total ? ' · ' + Math.round((100 * (row.completed || 0)) / row.total) + '%' : '')
          if (row.status === 'success') complete = true
        }
        if (done) break
      }
      if (!complete) throw new Error('Download interrupted. Try again to resume.')
      const repo = name
        .replace(/^(?:https?:\/\/)?(?:huggingface\.co|hf\.co)\//i, '')
        .replace(/\/$/, '')
      await refresh(
        repo.includes('/') ? 'hf.co/' + repo + (repo.includes(':') ? '' : ':latest') : repo,
      )
      $('progress').textContent = 'Downloaded. Check the active chat model above.'
    } catch (e) {
      $('progress').textContent = download.signal.aborted ? 'Download cancelled.' : e.message
    } finally {
      download = null
      $('cancel').hidden = true
      for (const id of ['download', 'repo', 'hf']) $(id).disabled = false
    }
  }
  refresh()
}
openPDF()
