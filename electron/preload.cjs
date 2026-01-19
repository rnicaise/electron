const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  openCsv: () => ipcRenderer.invoke('dialog:openCsv'),
  openVideo: () => ipcRenderer.invoke('dialog:openVideo'),
  readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
  toFileUrl: (filePath) => ipcRenderer.invoke('fs:toFileUrl', filePath),
  toMediaUrl: (filePath) => ipcRenderer.invoke('fs:toMediaUrl', filePath)
})
