// Fetch a pinned upstream binary during packaging only. Never download code at app launch.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, readFile, readdir, cp, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
const version = 'b13566'
const platforms = {
  'darwin-arm64': [
    'macos-arm64.tar.gz',
    'da35a53d9e46c8fe97768f6ef28c683664a3613f2beed9f64d9ee2bccfc7ad98',
  ],
  'linux-x64': [
    'ubuntu-x64.tar.gz',
    '3d06378960a49af7240025818275a7c963b5b11b3826cef0ca99297a78ce06f0',
  ],
  'win32-x64': [
    'win-cpu-x64.zip',
    'b327f978bf238b1b4ad2f561b03681e7b61ccdf26cfb22caf4fb2e9ba4c2826d',
  ],
}
const target = platforms[process.platform + '-' + process.arch]
if (!target) throw new Error('No pinned runtime for this platform.')
const [suffix, expected] = target
const work = await mkdtemp(join(tmpdir(), 'folio-build-'))
const dest = resolve('runtime')
const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server'
try {
  let bytes
  if (process.env.FOLIO_ARCHIVE) bytes = await readFile(process.env.FOLIO_ARCHIVE)
  else {
    const url =
      'https://github.com/ggml-org/llama.cpp/releases/download/' +
      version +
      '/llama-' +
      version +
      '-bin-' +
      suffix
    const response = await fetch(url)
    if (!response.ok) throw new Error('Runtime fetch failed ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw new Error('Wrong runtime digest')
  const archive = join(work, suffix)
  await writeFile(archive, bytes)
  execFileSync('tar', ['-xf', archive, '-C', work])
  const entries = await readdir(work, { recursive: true })
  const relative = entries.find((f) => f === exe || f.endsWith('/' + exe) || f.endsWith('\\' + exe))
  if (!relative) throw new Error('Missing llama-server')
  const base = join(work, relative, '..')
  await rm(dest, { recursive: true, force: true })
  await mkdir(dest)
  for (const file of await readdir(base)) {
    if (file === exe || /\.dylib$|\.dll$|\.so(\.[\d.]+)?$|^license/i.test(file))
      await cp(join(base, file), join(dest, file), { verbatimSymlinks: true })
  }
  if (!(await readdir(dest)).some((n) => /^license/i.test(n)))
    throw new Error('Missing llama.cpp license')
  execFileSync(join(dest, exe), ['--version'], {
    cwd: dest,
    stdio: 'inherit',
    env: { ...process.env, LD_LIBRARY_PATH: dest },
  })
} finally {
  await rm(work, { recursive: true, force: true })
}
