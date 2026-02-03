const { app, BrowserWindow, dialog, ipcMain, protocol } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { pathToFileURL } = require("node:url");

protocol.registerSchemesAsPrivileged([
  {
    scheme: "media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: "#0c111a",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (app.isPackaged) {
    const indexPath = path.join(__dirname, "../dist/index.html");
    win.loadFile(indexPath);
  } else {
    win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  }
};

app.whenReady().then(() => {
  protocol.registerStreamProtocol("media", async (request, callback) => {
    let urlPath = request.url.replace(/^media:\/\//, "");
    urlPath = decodeURIComponent(urlPath);

    // Ensure leading slash for absolute paths
    if (!urlPath.startsWith("/")) {
      urlPath = "/" + urlPath;
    }

    // Fix case sensitivity: browser lowercases the URL, but macOS paths are case-sensitive
    if (process.platform === "darwin" && urlPath.startsWith("/users/")) {
      urlPath = "/Users" + urlPath.slice(6);
    }

    const filePath = urlPath;
    const ext = path.extname(filePath).toLowerCase();
    const mimeType =
      {
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
        ".m4v": "video/x-m4v",
        ".webm": "video/webm",
      }[ext] || "application/octet-stream";

    try {
      if (process.env.FJ_DEBUG_MEDIA) {
        console.log("[media] request", request.url, "->", filePath);
      }
      const stat = await fsp.stat(filePath);
      const range = request.headers.Range || request.headers.range;
      let start = 0;
      let end = stat.size - 1;
      let statusCode = 200;
      const headers = {
        "Content-Type": mimeType,
        "Accept-Ranges": "bytes",
      };

      if (range) {
        const match = /bytes=(\d+)-(\d+)?/.exec(range);
        if (match) {
          start = Number(match[1]);
          end = match[2] ? Number(match[2]) : end;
          statusCode = 206;
          headers["Content-Range"] = `bytes ${start}-${end}/${stat.size}`;
        }
      }

      headers["Content-Length"] = String(end - start + 1);
      const stream = fs.createReadStream(filePath, { start, end });
      callback({ statusCode, headers, data: stream });
    } catch (error) {
      if (process.env.FJ_DEBUG_MEDIA) {
        console.error("[media] error", error);
      }
      callback({ statusCode: 404 });
    }
  });
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

ipcMain.handle("dialog:openCsv", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "CSV", extensions: ["csv"] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("dialog:openVideo", async () => {
  const result = await dialog.showOpenDialog({
    properties: ["openFile"],
    filters: [{ name: "Video", extensions: ["mp4", "mov", "m4v", "webm"] }],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle("fs:readFile", async (_event, filePath) => {
  if (!filePath) return null;
  return fsp.readFile(filePath, "utf-8");
});

ipcMain.handle("fs:readJsonFile", async (_event, filePath) => {
  if (!filePath) return null;
  try {
    const content = await fsp.readFile(filePath, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
});

ipcMain.handle("fs:writeJsonFile", async (_event, filePath, data) => {
  if (!filePath) return false;
  try {
    await fsp.writeFile(filePath, JSON.stringify(data, null, 2), "utf-8");
    return true;
  } catch (error) {
    console.error("[fs:writeJsonFile] error:", error);
    return false;
  }
});

ipcMain.handle("fs:toFileUrl", async (_event, filePath) => {
  if (!filePath) return null;
  return pathToFileURL(filePath).toString();
});

ipcMain.handle("fs:toMediaUrl", async (_event, filePath) => {
  if (!filePath) return null;
  const encoded = filePath
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const url = `media://${encoded}`;
  console.log("[toMediaUrl] input:", filePath);
  console.log("[toMediaUrl] output:", url);
  return url;
});

ipcMain.handle("fs:extractPhase", async (_event, { csvPath, csvPath2, videoPath, phase, csvDataSaddle, csvDataRider }) => {
  try {
    // Sauvegarder dans data/sample/ à la racine du projet
    const projectRoot = app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, "..");
    const extractionDir = path.join(projectRoot, "data", "sample");
    await fsp.mkdir(extractionDir, { recursive: true });
    console.log("[fs:extractPhase] Extraction vers:", extractionDir);

    // Générer un nom de fichier basé sur la date et la phase
    // Format: YYYYMMDD_HHMMSS_phaseType_startTime-endTime (ex: 20260203_143052_galop_12_50-18_75)
    const now = new Date();
    const dateStr = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}`;
    const timeStr = `${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
    const startStr = phase.start.toFixed(2).replace('.', '_');
    const endStr = phase.end.toFixed(2).replace('.', '_');
    const baseName = `${dateStr}_${timeStr}_${phase.phaseType}_${startStr}-${endStr}`;

    // Sauvegarder le CSV selle
    const csvSaddleOutputPath = path.join(extractionDir, `${baseName}_selle.csv`);
    await fsp.writeFile(csvSaddleOutputPath, csvDataSaddle, "utf-8");

    // Sauvegarder le CSV cavalier
    const csvRiderOutputPath = path.join(extractionDir, `${baseName}_cavalier.csv`);
    await fsp.writeFile(csvRiderOutputPath, csvDataRider, "utf-8");

    // Préparer la commande ffmpeg pour extraire la vidéo
    let videoOutputPath = null;
    let videoError = null;
    
    if (videoPath) {
      const videoExt = path.extname(videoPath);
      videoOutputPath = path.join(extractionDir, `${baseName}${videoExt}`);
      
      try {
        // Vérifier si ffmpeg est disponible
        const { spawn } = require('child_process');
        
        await new Promise((resolve, reject) => {
          const ffmpegCheck = spawn('which', ['ffmpeg']);
          let hasFFmpeg = false;
          
          ffmpegCheck.on('close', (code) => {
            hasFFmpeg = (code === 0);
            if (!hasFFmpeg) {
              reject(new Error('ffmpeg not found'));
            } else {
              resolve();
            }
          });
        });
        
        // Si ffmpeg est disponible, extraire la vidéo
        await new Promise((resolve, reject) => {
          // Utiliser les temps vidéo (avec offset appliqué)
          const videoStart = phase.videoStart !== undefined ? phase.videoStart : phase.start;
          const videoEnd = phase.videoEnd !== undefined ? phase.videoEnd : phase.end;
          const args = [
            '-i', videoPath,
            '-ss', videoStart.toString(),
            '-t', (videoEnd - videoStart).toString(),
            '-c', 'copy',
            '-avoid_negative_ts', 'make_zero',
            videoOutputPath
          ];
          
          const ffmpeg = spawn('ffmpeg', args);
          
          ffmpeg.on('close', (code) => {
            if (code === 0) {
              resolve();
            } else {
              reject(new Error(`ffmpeg exited with code ${code}`));
            }
          });
          
          ffmpeg.on('error', (err) => {
            reject(err);
          });
        });
      } catch (err) {
        videoError = err.message;
        videoOutputPath = null;
      }
    }

    return {
      success: true,
      csvSaddlePath: csvSaddleOutputPath,
      csvRiderPath: csvRiderOutputPath,
      videoPath: videoOutputPath,
      videoError: videoError,
    };
  } catch (error) {
    console.error("[fs:extractPhase] error:", error);
    return {
      success: false,
      error: error.message,
    };
  }
});

// Lister les fichiers extraits depuis data/sample/
ipcMain.handle("fs:listExtractedFiles", async (_event, csvPath) => {
  try {
    const projectRoot = app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, "..");
    const extractionDir = path.join(projectRoot, "data", "sample");
    
    // Vérifier si le dossier existe
    try {
      await fsp.access(extractionDir);
    } catch {
      return []; // Le dossier n'existe pas encore
    }
    
    const files = await fsp.readdir(extractionDir);
    
    // Grouper les fichiers par base name (partie commune sans _selle/_cavalier et extension)
    // Format: phaseType_startTime-endTime (ex: galop_12_50-18_75)
    const extractions = {};
    for (const file of files) {
      const ext = path.extname(file);
      let baseName = path.basename(file, ext);
      
      // Retirer les suffixes _selle et _cavalier pour grouper
      const isSaddle = baseName.endsWith('_selle');
      const isRider = baseName.endsWith('_cavalier');
      if (isSaddle) baseName = baseName.slice(0, -6);
      if (isRider) baseName = baseName.slice(0, -9);
      
      if (!extractions[baseName]) {
        extractions[baseName] = {
          baseName,
          csvSaddleFile: null,
          csvRiderFile: null,
          videoFile: null,
        };
      }
      
      if (ext === '.csv') {
        if (isSaddle) {
          extractions[baseName].csvSaddleFile = path.join(extractionDir, file);
        } else if (isRider) {
          extractions[baseName].csvRiderFile = path.join(extractionDir, file);
        }
      } else if (['.mp4', '.mov', '.m4v', '.webm'].includes(ext.toLowerCase())) {
        extractions[baseName].videoFile = path.join(extractionDir, file);
      }
    }
    
    // Parser les noms de fichiers pour extraire le type de phase et les temps
    // Format: phaseType_startTime-endTime (ex: galop_12_50-18_75)
    return Object.values(extractions).map(extraction => {
      const match = extraction.baseName.match(/^([^_]+)_(\d+_\d+)-(\d+_\d+)$/);
      let phaseType = null;
      let startTime = null;
      let endTime = null;
      
      if (match) {
        phaseType = match[1];
        startTime = parseFloat(match[2].replace('_', '.'));
        endTime = parseFloat(match[3].replace('_', '.'));
      }
      
      return {
        ...extraction,
        phaseType,
        startTime,
        endTime,
      };
    }).filter(e => e.phaseType !== null); // Ne garder que les fichiers valides
  } catch (error) {
    console.error("[fs:listExtractedFiles] error:", error);
    return [];
  }
});

// Lister tous les samples disponibles dans data/sample/
ipcMain.handle("fs:listSamples", async () => {
  try {
    const projectRoot = app.isPackaged ? path.dirname(app.getPath('exe')) : path.join(__dirname, "..");
    const samplesDir = path.join(projectRoot, "data", "sample");
    
    try {
      await fsp.access(samplesDir);
    } catch {
      return [];
    }
    
    const files = await fsp.readdir(samplesDir);
    
    // Grouper les fichiers par base name
    const samples = {};
    for (const file of files) {
      const ext = path.extname(file).toLowerCase();
      let baseName = path.basename(file, ext);
      
      const isSaddle = baseName.endsWith('_selle');
      const isRider = baseName.endsWith('_cavalier');
      if (isSaddle) baseName = baseName.slice(0, -6);
      if (isRider) baseName = baseName.slice(0, -9);
      
      if (!samples[baseName]) {
        samples[baseName] = {
          baseName,
          csvSaddleFile: null,
          csvRiderFile: null,
          videoFile: null,
        };
      }
      
      const fullPath = path.join(samplesDir, file);
      if (ext === '.csv') {
        if (isSaddle) {
          samples[baseName].csvSaddleFile = fullPath;
        } else if (isRider) {
          samples[baseName].csvRiderFile = fullPath;
        }
      } else if (['.mp4', '.mov', '.m4v', '.webm'].includes(ext)) {
        samples[baseName].videoFile = fullPath;
      }
    }
    
    // Parser les noms pour extraire phaseType et temps, et récupérer la date
    const results = [];
    for (const sample of Object.values(samples)) {
      // Nouveau format: YYYYMMDD_HHMMSS_phaseType_startTime-endTime
      const matchNew = sample.baseName.match(/^(\d{8})_(\d{6})_([^_]+)_(\d+_\d+)-(\d+_\d+)$/);
      // Ancien format: phaseType_startTime-endTime
      const matchOld = sample.baseName.match(/^([^_]+)_(\d+_\d+)-(\d+_\d+)$/);
      
      let dateStr = null;
      let phaseType = null;
      let startTime = null;
      let endTime = null;
      
      if (matchNew) {
        // Format: 20260203_143052_galop_12_50-18_75
        const dateRaw = matchNew[1]; // 20260203
        const timeRaw = matchNew[2]; // 143052
        dateStr = `${dateRaw.slice(0,4)}-${dateRaw.slice(4,6)}-${dateRaw.slice(6,8)} ${timeRaw.slice(0,2)}:${timeRaw.slice(2,4)}:${timeRaw.slice(4,6)}`;
        phaseType = matchNew[3];
        startTime = parseFloat(matchNew[4].replace('_', '.'));
        endTime = parseFloat(matchNew[5].replace('_', '.'));
      } else if (matchOld) {
        phaseType = matchOld[1];
        startTime = parseFloat(matchOld[2].replace('_', '.'));
        endTime = parseFloat(matchOld[3].replace('_', '.'));
        // Récupérer la date de modification du fichier
        const refFile = sample.csvSaddleFile || sample.csvRiderFile;
        if (refFile) {
          try {
            const stat = await fsp.stat(refFile);
            const d = stat.mtime;
            dateStr = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`;
          } catch {}
        }
      }
      
      if (sample.csvSaddleFile || sample.csvRiderFile) {
        results.push({
          ...sample,
          dateStr,
          phaseType,
          startTime,
          endTime,
          displayName: sample.baseName,
        });
      }
    }
    
    // Trier par date décroissante
    results.sort((a, b) => (b.dateStr || '').localeCompare(a.dateStr || ''));
    return results;
  } catch (error) {
    console.error("[fs:listSamples] error:", error);
    return [];
  }
});
