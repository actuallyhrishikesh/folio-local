export function setupDesktop({ $, model, activeModel }) {
  const api = window.folio
  const size = (n) => (n >= 1e9 ? (n / 1e9).toFixed(2) + ' GB' : Math.round(n / 1e6) + ' MB')
  $('settings').innerHTML = `
 <button id="close" aria-label="Close">×</button>
 <h2 id="modelTitle">Choose a model</h2>
 <p>Folio runs models on your computer. Download one from Hugging Face or import a GGUF file to work offline.</p>
 <section id="modelsDesktop">
 <label for="models">On this computer</label>
 <select id="models"></select>
 <div class="actions"><button id="importFile" class="outline">Import GGUF…</button><button id="folder">Show model folder</button></div>
 </section>
 <hr>
 <label for="preset">Download from Hugging Face</label>
 <select id="preset">
 <option value="3">Qwen2.5 3B Instruct · 2.10 GB</option>
 <option value="1.5">Qwen2.5 1.5B Instruct · 1.12 GB</option>
 <option value="0.5">Qwen2.5 0.5B Instruct · 491 MB</option>
 <option value="">Other GGUF repository…</option>
 </select>
 <form id="lookup"><input id="custom" hidden placeholder="owner/repository or Hugging Face URL" aria-label="GGUF repository" maxlength="200" spellcheck="false">
 <button class="outline" id="check">Check available files</button></form>
 <div id="choice" hidden>
 <label for="variant">Single-file GGUF</label>
 <select id="variant"></select>
 <button id="card"></button>
 <p>Review the model card and license before downloading. Only use models from publishers you trust.</p>
 <button class="primary" id="install">Download model</button>
 </div>
 <progress id="meter" hidden></progress>
 <button id="cancel" hidden>Cancel download</button>
 <p role="status" id="progress"></p>
 <button id="done" class="primary">Start reading</button>`
  const status = (t) => ($('progress').textContent = t)
  const busy = (flag) => {
    for (const id of ['check', 'preset', 'custom', 'variant', 'install', 'importFile'])
      $(id).disabled = flag
  }
  function select() {
    activeModel()
    if (model()) localStorage.setItem('model', model())
    $('done').hidden = !model()
    $('models').disabled = !model()
  }
  async function refresh(prefer = localStorage.getItem('model')) {
    const names = await api.models()
    $('models').replaceChildren(...names.map((name) => new Option(name, name)))
    if (!names.length) $('models').append(new Option('No models installed', ''))
    if (names.includes(prefer)) $('models').value = prefer
    select()
  }
  $('models').onchange = select
  $('modelBtn').onclick = $('setup').onclick = () => {
    $('settings').showModal()
    refresh().catch((e) => status(e.message))
  }
  $('close').onclick = $('done').onclick = () => $('settings').close()
  $('folder').onclick = () => api.folder().catch((e) => status(e.message))
  $('importFile').onclick = async () => {
    busy(true)
    status('Choose a GGUF to copy into the model folder…')
    try {
      const name = await api.import()
      if (name) await refresh(name)
      status(name ? 'Imported and selected.' : '')
    } catch (e) {
      status(e.message)
    } finally {
      busy(false)
    }
  }
  $('preset').onchange = $('custom').oninput = () => {
    $('choice').hidden = true
    $('custom').hidden = Boolean($('preset').value)
    status('')
  }
  $('lookup').onsubmit = async (e) => {
    e.preventDefault()
    const preset = $('preset').value
    const repo = preset
      ? 'Qwen/Qwen2.5-' + preset + 'B-Instruct-GGUF:Q4_K_M'
      : $('custom').value.trim()
    busy(true)
    $('choice').hidden = true
    status('Looking up model files…')
    try {
      const catalog = await api.inspect(repo)
      $('variant').replaceChildren(
        ...catalog.files.map((f) => new Option(f.name + ' · ' + size(f.size), f.name)),
      )
      const preferred = catalog.files.find((f) => /q4_k_m/i.test(f.name))
      if (preferred) $('variant').value = preferred.name
      $('card').textContent = 'Model card · ' + catalog.license + ' ↗'
      $('choice').hidden = false
      status('')
    } catch (e) {
      status(e.message)
    } finally {
      busy(false)
    }
  }
  $('card').onclick = () => api.card().catch((e) => status(e.message))
  api.onProgress(({ received, total }) => {
    $('meter').value = received / total
    status(
      size(received) + ' of ' + size(total) + ' · ' + Math.floor((received / total) * 100) + '%',
    )
  })
  $('cancel').onclick = () => api.cancel()
  $('install').onclick = async () => {
    busy(true)
    $('meter').value = 0
    $('meter').hidden = $('cancel').hidden = false
    status('Starting download…')
    try {
      const name = await api.install($('variant').value)
      await refresh(name)
      $('choice').hidden = true
      status('Download verified. Your model is selected.')
    } catch (e) {
      status(e.message)
    } finally {
      busy(false)
      $('meter').hidden = $('cancel').hidden = true
    }
  }
  refresh()
    .then(() => {
      if (!model()) $('settings').showModal()
    })
    .catch((e) => status(e.message))
}
