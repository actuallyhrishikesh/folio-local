// Keep page boundaries intact so that every excerpt has a physical PDF page.
export const clean = (text) => text.replace(/\s+/gu, ' ').trim()
const stop = new Set(
  'what which how was were does did do the and are for that this with from you tell can about would could when where why who their they has have had its into page document pdf please explain summarize'.split(
    ' ',
  ),
)

function terms(text) {
  const words =
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) || []
  return words.filter((w) => !stop.has(w)).map((w) => w.replace(/([a-z]{3,})s$/, '$1'))
}

export function indexPage(page, raw) {
  const text = clean(raw)
  const chunks = []
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 1300, text.length)
    if (end < text.length) {
      const breakAt = text.lastIndexOf(' ', end)
      if (breakAt > start + 1050) end = breakAt
    }
    const part = text.slice(start, end).trim()
    const tokens = terms(part)
    const counts = new Map()
    for (const token of tokens) counts.set(token, (counts.get(token) || 0) + 1)
    chunks.push({ page, text: part, counts, length: tokens.length })
    if (end === text.length) break
    start = end - 180
  }
  return chunks
}

export function retrieve(chunks, question, { page, onlyPage, previous = '' } = {}) {
  const pool = onlyPage ? chunks.filter((c) => c.page === page) : chunks
  if (!pool.length) return []
  const query = new Set(terms(question))
  const weights = new Map([...query].map((w) => [w, 1]))
  if (query.size <= 4) {
    for (const word of terms(previous)) if (!weights.has(word)) weights.set(word, 0.3)
  }
  const n = pool.length
  const average = pool.reduce((a, c) => a + c.length, 0) / n || 1
  // BM25 with a small recency bias for short follow-ups.
  for (const [word, weight] of weights) {
    const df = pool.reduce((sum, c) => sum + Number(c.counts.has(word)), 0)
    weights.set(word, weight * Math.log(1 + (n - df + 0.5) / (df + 0.5)))
  }
  const ranked = pool
    .map((c) => {
      let score = 0
      for (const [word, idf] of weights) {
        const tf = c.counts.get(word) || 0
        score += (idf * tf * 2.2) / (tf + 1.2 * (0.25 + (0.75 * c.length) / average))
      }
      return { c, score }
    })
    .sort((a, b) => b.score - a.score)
  let best = ranked.slice(0, 5).map((r) => r.c)
  if (
    n > 5 &&
    (ranked[0].score === 0 ||
      /^(summarize|give me an overview) (the |this )?(pdf|document|page)\b/i.test(question))
  ) {
    best = Array.from({ length: 5 }, (_, i) => pool[Math.round((i * (n - 1)) / 4)])
  }
  return best.map(({ page, text }) => ({ page, text }))
}

// A model cannot invent a clickable citation. Only return snippets present in
// the supplied source page, allowing whitespace differences from PDF extraction.
export function verify(sources, evidence) {
  const result = []
  for (const item of evidence || []) {
    if (typeof item?.quote !== 'string') continue
    const quote = clean(item.quote)
    if (quote.length < 8 || quote.length > 480) continue
    const page = Number(item.page)
    if (sources.some((s) => s.page === page && clean(s.text).includes(quote))) {
      result.push({ page, quote })
    }
  }
  return result.slice(0, 3)
}
