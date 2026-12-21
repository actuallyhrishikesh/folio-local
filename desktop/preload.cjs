const { contextBridge, ipcRenderer } = require('electron')
const bridge = {}
for (const method of [
  'models',
  'inspect',
  'install',
  'import',
  'folder',
  'cancel',
  'ask',
  'stop',
  'card',
]) {
  bridge[method] = async (data) => {
    const { result, error } = await ipcRenderer.invoke('folio:' + method, data)
    if (error) throw new Error(error)
    return result
  }
}
bridge.onProgress = (fn) => ipcRenderer.on('folio:progress', (_, progress) => fn(progress))
contextBridge.exposeInMainWorld('folio', bridge)
