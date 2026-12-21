import { createHash, randomUUID } from 'node:crypto'
import { basename, join } from 'node:path'
import { copyFile, link, mkdir, open, readdir, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'

const maxBytes = 32 * 1024 ** 3
const validName = (name) =>
  typeof name === 'string' &&
  /^[a-z0-9_][\w. +()-]{0,180}\.gguf$/i.test(name) &&
  !/-(?:\d{5})-of-\d{5}\.gguf$/i.test(name) &&
  !/^mmproj/i.test(name)

export function parseRepo(input) {
  const match = String(input)
    .trim()
    .match(
      /^(?:(?:https:\/\/)?(?:huggingface\.co|hf\.co)\/)?([\w-]+\/[\w-][\w.-]*)\/?(?::([\w.-]+))?$/i,
    )
  if (!match || input.length > 200 || input.includes('..'))
    throw new Error('Enter a public Hugging Face owner/repository or its URL.')
  return { repo: match[1], tag: match[2] || '' }
}
export async function inspectRepo(input, signal) {
  const { repo, tag } = parseRepo(input)
  const response = await fetch('https://huggingface.co/api/models/' + repo + '?blobs=true', {
    signal,
    redirect: 'error',
  })
  if (!response.ok)
    throw new Error('Cannot access this public repository. Check the name and connection.')
  const { sha, siblings, cardData } = await response.json()
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Missing repository revision.')
  const files = siblings
    .filter(
      (f) =>
        validName(f.rfilename) &&
        /^[0-9a-f]{64}$/.test(f.lfs?.sha256) &&
        f.size > 0 &&
        f.size <= maxBytes &&
        f.rfilename.toLowerCase().includes(tag.toLowerCase()),
    )
    .map((f) => ({ name: f.rfilename, size: f.size, hash: f.lfs.sha256 }))
    .sort((a, b) => a.size - b.size)
  if (!files.length)
    throw new Error(
      'No matching single-file GGUF found (32 GiB limit). Check the repository and tag.',
    )
  return { repo, sha, files, license: String(cardData?.license || 'See model card') }
}

async function save(folder, name, writer) {
  if (!validName(name))
    throw new Error('Choose a single GGUF with a simple filename, such as my-model.gguf.')
  await mkdir(folder, { recursive: true })
  const temp = join(folder, '.' + randomUUID() + '.partial')
  try {
    await writer(temp)
    const file = await open(temp, 'r')
    try {
      const header = Buffer.alloc(4)
      await file.read(header, 0, 4, 0)
      if (header.toString() !== 'GGUF') throw new Error('File is not a GGUF model.')
    } finally {
      await file.close()
    }
    await link(temp, join(folder, name))
    return name
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(
        'This filename is already installed. Choose it above or move the old file first.',
      )
    if (error.code === 'ENOSPC') throw new Error('Insufficient disk space for this model.')
    throw error
  } finally {
    await rm(temp, { force: true })
  }
}

export const importModel = (folder, path) =>
  save(folder, basename(path), (temp) => copyFile(path, temp))
export async function installed(folder) {
  await mkdir(folder, { recursive: true })
  return (await readdir(folder, { withFileTypes: true }))
    .filter((d) => d.isFile() && validName(d.name))
    .map((d) => d.name)
    .sort()
}

export async function downloadModel(folder, catalog, name, onProgress, signal) {
  const entry = catalog?.files.find((f) => f.name === name)
  if (!entry) throw new Error('Choose a file from the current repository.')
  if ((await installed(folder)).includes(name))
    throw new Error('This file is already installed. Select it above.')
  return save(folder, name, async (temp) => {
    const url =
      'https://huggingface.co/' +
      catalog.repo +
      '/resolve/' +
      catalog.sha +
      '/' +
      encodeURIComponent(name)
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body)
      throw new Error('Download failed. Check that the model is publicly accessible.')
    const hash = createHash('sha256')
    let received = 0,
      last = 0
    const meter = new Transform({
      transform(data, enc, cb) {
        received += data.length
        if (received > entry.size) return cb(new Error('Download exceeded the expected size.'))
        hash.update(data)
        if (Date.now() - last > 200) {
          onProgress(received, entry.size)
          last = Date.now()
        }
        cb(null, data)
      },
    })
    await pipeline(response.body, meter, createWriteStream(temp, { flags: 'wx' }), { signal })
    if (received !== entry.size || hash.digest('hex') !== entry.hash)
      throw new Error('The download failed its integrity check. Please retry.')
    onProgress(received, entry.size)
  })
}
