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
  runStumpyAnalysis: (payload) => ipcRenderer.invoke("python:stumpy", payload),
  runRupturesAnalysis: (payload) => ipcRenderer.invoke("python:ruptures", payload),
  extractPhase: (options) => ipcRenderer.invoke("fs:extractPhase", options),
  listExtractedFiles: (csvPath) => ipcRenderer.invoke("fs:listExtractedFiles", csvPath),
  listSamples: () => ipcRenderer.invoke("fs:listSamples"),

  // Cloud (Supabase)
  cloudUploadSample: (opts) => ipcRenderer.invoke("cloud:uploadSample", opts),
  cloudListSamples: () => ipcRenderer.invoke("cloud:listSamples"),
  cloudDownloadSample: (opts) => ipcRenderer.invoke("cloud:downloadSample", opts),
  cloudDeleteSample: (opts) => ipcRenderer.invoke("cloud:deleteSample", opts),
  cloudRenameSample: (opts) => ipcRenderer.invoke("cloud:renameSample", opts),
  cloudSavePhaseMotifs: (opts) => ipcRenderer.invoke("cloud:savePhaseMotifs", opts),
  cloudListPhaseMotifs: (opts) => ipcRenderer.invoke("cloud:listPhaseMotifs", opts),
  cloudDeletePhaseMotif: (opts) => ipcRenderer.invoke("cloud:deletePhaseMotif", opts),
  cloudDeleteAllPhaseMotifs: () => ipcRenderer.invoke("cloud:deleteAllPhaseMotifs"),
});
