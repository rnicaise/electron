const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  openCsv: () => ipcRenderer.invoke("dialog:openCsv"),
  openVideo: () => ipcRenderer.invoke("dialog:openVideo"),
  readFile: (filePath) => ipcRenderer.invoke("fs:readFile", filePath),
  readJsonFile: (filePath) => ipcRenderer.invoke("fs:readJsonFile", filePath),
  writeJsonFile: (filePath, data) =>
    ipcRenderer.invoke("fs:writeJsonFile", filePath, data),
  toFileUrl: (filePath) => ipcRenderer.invoke("fs:toFileUrl", filePath),
  toMediaUrl: (filePath) => ipcRenderer.invoke("fs:toMediaUrl", filePath),
  extractPhase: (options) => ipcRenderer.invoke("fs:extractPhase", options),
  listExtractedFiles: (csvPath) => ipcRenderer.invoke("fs:listExtractedFiles", csvPath),
  listSamples: () => ipcRenderer.invoke("fs:listSamples"),
});
