import { app, BrowserWindow, dialog, ipcMain, protocol, session, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { Engine } from './runtime.js'
import { installed, inspectRepo, importModel, downloadModel } from './library.js'

const origin = 'folio://reader'
const smoke = process.argv.includes('--folio-smoke')
const root = app.getAppPath()
const folder = join(app.getPath('userData'), 'models')
const engine = new Engine(join(app.isPackaged ? process.resourcesPath : root, 'runtime'))
let window, catalog, download, generation
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'folio',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
}
async function asset(request) {
  const url = new URL(request.url)
  if (url.host !== 'reader' || request.method !== 'GET') return new Response(null, { status: 403 })
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  let file
  if (
    /^\/(index\.html|style\.css|app\.js|reading\.js|desktop\.js|mark\.svg|sample\.pdf)$/.test(path)
  )
    file = join(root, 'public', path)
  if (
    /^\/pdfjs\/(build\/(pdf|pdf\.worker|pdf\.renderer)\.min\.mjs|(wasm|iccs|cmaps|standard_fonts)\/[\w-][\w.-]*)$/.test(
      path,
    )
  )
    file = join(root, 'node_modules/pdfjs-dist', path.slice(7))
  if (!file) return new Response(null, { status: 404 })
  try {
    return new Response(await readFile(file), {
      headers: {
        'Content-Type': mime[extname(path)] || 'application/octet-stream',
        'Content-Security-Policy':
          "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    })
  } catch {
    return new Response(null, { status: 404 })
  }
}

const actions = {
  models: () => installed(folder),
  async inspect(input) {
    catalog = await inspectRepo(input, AbortSignal.timeout(30000))
    return catalog
  },
  async card() {
    if (catalog) await shell.openExternal('https://huggingface.co/' + catalog.repo)
  },
  async folder() {
    await installed(folder)
    const error = await shell.openPath(folder)
    if (error) throw new Error(error)
  },
  async import() {
    const result = await dialog.showOpenDialog(window, {
      title: 'Copy a GGUF into Folio Local',
      filters: [{ name: 'GGUF models', extensions: ['gguf'] }],
      properties: ['openFile'],
    })
    if (!result.canceled) return importModel(folder, result.filePaths[0])
  },
  async install(name) {
    if (download) throw new Error('A download is already in progress.')
    download = new AbortController()
    try {
      return await downloadModel(
        folder,
        catalog,
        name,
        (received, total) => {
          if (!window.isDestroyed()) window.webContents.send('folio:progress', { received, total })
        },
        download.signal,
      )
    } finally {
      download = null
    }
  },
  cancel() {
    download?.abort()
  },
  stop() {
    generation?.abort()
    engine.stop()
  },
  async ask(data) {
    if (!(await installed(folder)).includes(data?.model))
      throw new Error('Select an installed GGUF model first.')
    generation?.abort()
    const current = (generation = new AbortController())
    try {
      return await engine.answer(join(folder, data.model), data, current.signal)
    } finally {
      if (generation === current) generation = null
    }
  },
}
for (const [name, action] of Object.entries(actions)) {
  ipcMain.handle('folio:' + name, async (event, data) => {
    if (
      event.sender !== window.webContents ||
      event.senderFrame !== window.webContents.mainFrame ||
      !event.senderFrame.url.startsWith(origin + '/')
    )
      return { error: 'Invalid window' }
    try {
      return { result: await action(data) }
    } catch (error) {
      return {
        error:
          error.name === 'AbortError'
            ? 'Cancelled.'
            : error.message === 'fetch failed'
              ? 'Connection failed. Check your network or try a different model.'
              : error.message,
      }
    }
  })
}
app.on('before-quit', () => {
  download?.abort()
  actions.stop()
})
app.on('window-all-closed', () => app.quit())
app
  .whenReady()
  .then(async () => {
    protocol.handle('folio', asset)
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, cb) => cb(false))
    window = new BrowserWindow({
      width: 1280,
      height: 860,
      minWidth: 820,
      minHeight: 620,
      show: !smoke,
      backgroundColor: '#fdfdf9',
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(import.meta.dirname, 'preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    })
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    window.webContents.on('will-navigate', (e) => e.preventDefault())
    window.webContents.on('render-process-gone', () => {
      actions.stop()
      download?.abort()
    })
    if (smoke) {
      window.webContents.on('console-message', (_e, details) => console.log(details.message))
      setTimeout(() => app.exit(1), 45000)
    }
    await window.loadURL(origin + '/')
    if (smoke) {
      const ok = await window.webContents.executeJavaScript(`(async()=>{
    for(let i=0;i<150;i++){
      if(document.querySelector('#sheet canvas') && document.querySelector('#total').textContent==='/ 3'
        && document.querySelector('#modelsDesktop') && !document.querySelector('#quiz').disabled){
        await window.folio.models()
        return true
      }
      await new Promise(resolve=>setTimeout(resolve,180))
    }
    console.error(document.body.innerText)
    return false
  })()`)
      console.log('Desktop smoke test', ok)
      app.exit(ok ? 0 : 1)
    }
  })
  .catch((error) => {
    console.error(error)
    app.exit(1)
  })
