const { app, BrowserWindow, dialog, ipcMain, protocol } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { getSupabase, BUCKET_NAME } = require("./supabase.cjs");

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

function runStumpyAnalysis(payload = {}) {
  return new Promise((resolve, reject) => {
    const projectRoot = app.isPackaged
      ? path.dirname(app.getPath("exe"))
      : path.join(__dirname, "..");
    const scriptPath = path.join(projectRoot, "python", "stumpy_analyzer.py");
    const venvPython = process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", "python.exe")
      : path.join(projectRoot, ".venv", "bin", "python3");
    const pythonBin = process.env.FJ_PYTHON_BIN || (fs.existsSync(venvPython) ? venvPython : "python3");

    const child = spawn(pythonBin, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const safeResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const safeReject = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      safeReject(new Error(`Impossible de lancer Python (${pythonBin}): ${error.message}`));
    });

    child.stdin.on("error", (error) => {
      if (error && error.code === "EPIPE") {
        safeReject(new Error("Le script Python s'est fermé prématurément (EPIPE). Vérifie l'installation STUMPY."));
        return;
      }
      safeReject(new Error(`Erreur d'entrée Python: ${error.message}`));
    });

    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        safeReject(new Error(stderr.trim() || `Le script Python a échoué (code ${code})`));
        return;
      }

      try {
        const parsed = JSON.parse(stdout.trim() || "{}");
        safeResolve(parsed);
      } catch {
        safeReject(new Error(`Réponse Python invalide: ${stdout || stderr}`));
      }
    });

    try {
      child.stdin.end(JSON.stringify(payload));
    } catch (error) {
      safeReject(new Error(`Impossible d'envoyer le payload à Python: ${error.message}`));
    }
  });
}

function runRupturesAnalysis(payload = {}) {
  return new Promise((resolve, reject) => {
    const projectRoot = app.isPackaged
      ? path.dirname(app.getPath("exe"))
      : path.join(__dirname, "..");
    const scriptPath = path.join(projectRoot, "python", "ruptures_analyzer.py");
    const venvPython = process.platform === "win32"
      ? path.join(projectRoot, ".venv", "Scripts", "python.exe")
      : path.join(projectRoot, ".venv", "bin", "python3");
    const pythonBin = process.env.FJ_PYTHON_BIN || (fs.existsSync(venvPython) ? venvPython : "python3");

    const child = spawn(pythonBin, [scriptPath], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timeoutMs = Math.max(5000, Number(payload?.timeoutMs) || 30000);
    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      child.kill("SIGKILL");
      safeReject(new Error(`Analyse rupture trop longue (>${Math.round(timeoutMs / 1000)}s). Essaie un jump plus grand ou un signal plus court.`));
    }, timeoutMs);

    const safeResolve = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      resolve(value);
    };

    const safeReject = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      reject(error);
    };

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", (error) => {
      safeReject(new Error(`Impossible de lancer Python (${pythonBin}): ${error.message}`));
    });

    child.stdin.on("error", (error) => {
      if (error && error.code === "EPIPE") {
        safeReject(new Error("Le script Python ruptures s'est fermé prématurément (EPIPE). Vérifie l'installation de ruptures."));
        return;
      }
      safeReject(new Error(`Erreur d'entrée Python: ${error.message}`));
    });

    child.on("close", (code) => {
      if (code !== 0 && !stdout.trim()) {
        safeReject(new Error(stderr.trim() || `Le script Python a échoué (code ${code})`));
        return;
      }

      try {
        const parsed = JSON.parse(stdout.trim() || "{}");
        safeResolve(parsed);
      } catch {
        safeReject(new Error(`Réponse Python invalide: ${stdout || stderr}`));
      }
    });

    try {
      child.stdin.end(JSON.stringify(payload));
    } catch (error) {
      safeReject(new Error(`Impossible d'envoyer le payload à Python: ${error.message}`));
    }
  });
}

ipcMain.handle("python:stumpy", async (_event, payload) => {
  try {
    return await runStumpyAnalysis(payload);
  } catch (error) {
    return {
      ok: false,
      error: error.message,
    };
  }
});

ipcMain.handle("python:ruptures", async (_event, payload) => {
  try {
    return await runRupturesAnalysis(payload);
  } catch (error) {
    return {
      ok: false,
      error: error.message,
    };
  }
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

// ─── Supabase Cloud Handlers ───────────────────────────────────────────

// Upload un échantillon complet (CSV selle, CSV cavalier, vidéo, métadonnées)
// Upload une phase individuelle vers le cloud
// Accepte soit des chemins fichiers (csvSaddlePath/csvRiderPath/videoPath)
// soit du contenu CSV direct (csvDataSaddle/csvDataRider) pour les phases extraites à la volée
const MAX_UPLOAD_SIZE = 50 * 1024 * 1024; // 50 MB (limite Supabase free)

/**
 * Compress a video with ffmpeg to stay under the Supabase upload limit.
 * Returns the path to the compressed temp file, or null if ffmpeg unavailable.
 */
async function compressVideoForUpload(inputPath) {
  const { spawn } = require("child_process");
  const os = require("os");
  const tmpPath = path.join(os.tmpdir(), `fj_upload_${Date.now()}.mp4`);

  return new Promise((resolve) => {
    const ffmpeg = spawn("ffmpeg", [
      "-i", inputPath,
      "-vf", "scale='min(1280,iw)':-2",   // max 720p width
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "28",                         // qualité correcte, taille réduite
      "-c:a", "aac", "-b:a", "128k",
      "-movflags", "+faststart",
      "-y",                                 // overwrite
      tmpPath,
    ]);

    ffmpeg.on("error", () => resolve(null));       // ffmpeg not found
    ffmpeg.on("close", (code) => {
      if (code === 0) resolve(tmpPath);
      else resolve(null);
    });
  });
}

ipcMain.handle("cloud:uploadSample", async (_event, {
  sampleId, name,
  csvSaddlePath, csvRiderPath, videoPath,
  csvDataSaddle, csvDataRider,
  metadata,
}) => {
  try {
    const supabase = await getSupabase();
    const prefix = `${sampleId}/`;
    const uploadedFiles = [];
    let tempVideoPath = null; // pour cleanup éventuel

    console.log(`[cloud:uploadSample] Starting upload for ${sampleId}`);
    console.log(`[cloud:uploadSample] csvSaddlePath=${csvSaddlePath}, csvRiderPath=${csvRiderPath}, csvDataSaddle=${!!csvDataSaddle}, csvDataRider=${!!csvDataRider}`);

    // Upload CSV selle (contenu direct ou fichier)
    const saddleBuf = csvDataSaddle
      ? Buffer.from(csvDataSaddle, "utf-8")
      : csvSaddlePath ? await fsp.readFile(csvSaddlePath) : null;
    if (saddleBuf) {
      const fileName = `${prefix}selle.csv`;
      const { error } = await supabase.storage.from(BUCKET_NAME).upload(fileName, saddleBuf, {
        contentType: "text/csv",
        upsert: true,
      });
      if (error) throw new Error(`Upload selle.csv: ${error.message}`);
      uploadedFiles.push(fileName);
    }

    // Upload CSV cavalier (contenu direct ou fichier)
    const riderBuf = csvDataRider
      ? Buffer.from(csvDataRider, "utf-8")
      : csvRiderPath ? await fsp.readFile(csvRiderPath) : null;
    if (riderBuf) {
      const fileName = `${prefix}cavalier.csv`;
      const { error } = await supabase.storage.from(BUCKET_NAME).upload(fileName, riderBuf, {
        contentType: "text/csv",
        upsert: true,
      });
      if (error) throw new Error(`Upload cavalier.csv: ${error.message}`);
      uploadedFiles.push(fileName);
    }

    // Upload vidéo — compresser si trop grosse
    if (videoPath) {
      let videoBufPath = videoPath;
      const stat = await fsp.stat(videoPath);
      console.log(`[cloud] Video size: ${(stat.size / 1024 / 1024).toFixed(1)} MB`);

      if (stat.size > MAX_UPLOAD_SIZE) {
        console.log("[cloud] Video exceeds limit, compressing with ffmpeg...");
        const compressed = await compressVideoForUpload(videoPath);
        if (compressed) {
          const compStat = await fsp.stat(compressed);
          console.log(`[cloud] Compressed: ${(compStat.size / 1024 / 1024).toFixed(1)} MB`);
          if (compStat.size <= MAX_UPLOAD_SIZE) {
            videoBufPath = compressed;
            tempVideoPath = compressed;
          } else {
            // Même compressé c'est trop gros → cleanup & skip
            await fsp.unlink(compressed).catch(() => {});
            console.warn("[cloud] Compressed video still too large, skipping video upload");
            videoBufPath = null;
          }
        } else {
          console.warn("[cloud] ffmpeg unavailable, skipping large video upload");
          videoBufPath = null;
        }
      }

      if (videoBufPath) {
        const buf = await fsp.readFile(videoBufPath);
        const fileName = `${prefix}video.mp4`;
        const { error } = await supabase.storage.from(BUCKET_NAME).upload(fileName, buf, {
          contentType: "video/mp4",
          upsert: true,
        });
        if (error) throw new Error(`Upload video: ${error.message}`);
        uploadedFiles.push(fileName);
      }

      // Cleanup temp file
      if (tempVideoPath) {
        await fsp.unlink(tempVideoPath).catch(() => {});
      }
    }

    // Insérer/mettre à jour les métadonnées dans la table
    const { error: dbError } = await supabase.from("samples").upsert({
      id: sampleId,
      name: name || sampleId,
      video_offset: metadata?.videoOffset || 0,
      csv2_offset: metadata?.csv2Offset || 0,
      phases: metadata?.phases || [],
      has_saddle: !!saddleBuf,
      has_rider: !!riderBuf,
      has_video: !!videoPath,
      uploaded_at: new Date().toISOString(),
    }, { onConflict: "id" });

    if (dbError) throw new Error(`DB upsert: ${dbError.message}`);

    console.log(`[cloud:uploadSample] Uploaded ${uploadedFiles.length} files for ${sampleId}`);
    return { success: true, files: uploadedFiles };
  } catch (error) {
    console.error("[cloud:uploadSample] error:", error);
    return { success: false, error: error.message };
  }
});

// Lister les échantillons en ligne
ipcMain.handle("cloud:listSamples", async () => {
  try {
    const supabase = await getSupabase();
    const { data, error } = await supabase
      .from("samples")
      .select("*")
      .order("uploaded_at", { ascending: false });

    if (error) throw new Error(error.message);
    return { success: true, samples: data || [] };
  } catch (error) {
    console.error("[cloud:listSamples] error:", error);
    return { success: false, error: error.message, samples: [] };
  }
});

// Télécharger un échantillon depuis le cloud vers un dossier local
ipcMain.handle("cloud:downloadSample", async (_event, { sampleId }) => {
  try {
    const supabase = await getSupabase();

    // Créer le dossier local
    const projectRoot = app.isPackaged ? path.dirname(app.getPath("exe")) : path.join(__dirname, "..");
    const localDir = path.join(projectRoot, "data", "cloud", sampleId);
    await fsp.mkdir(localDir, { recursive: true });

    // Lister les fichiers dans le bucket pour ce sample
    const { data: fileList, error: listError } = await supabase.storage
      .from(BUCKET_NAME)
      .list(sampleId);

    if (listError) throw new Error(listError.message);

    const downloaded = {};
    for (const file of fileList || []) {
      const remotePath = `${sampleId}/${file.name}`;
      const { data, error } = await supabase.storage
        .from(BUCKET_NAME)
        .download(remotePath);

      if (error) {
        console.warn(`[cloud:downloadSample] skip ${remotePath}: ${error.message}`);
        continue;
      }

      const localPath = path.join(localDir, file.name);
      const arrayBuf = await data.arrayBuffer();
      await fsp.writeFile(localPath, Buffer.from(arrayBuf));

      if (file.name === "selle.csv") downloaded.csvSaddlePath = localPath;
      else if (file.name === "cavalier.csv") downloaded.csvRiderPath = localPath;
      else if (file.name.startsWith("video")) downloaded.videoPath = localPath;
    }

    // Récupérer les métadonnées
    const { data: meta } = await supabase
      .from("samples")
      .select("*")
      .eq("id", sampleId)
      .single();

    console.log(`[cloud:downloadSample] Downloaded ${Object.keys(downloaded).length} files for ${sampleId}`);
    return { success: true, ...downloaded, metadata: meta };
  } catch (error) {
    console.error("[cloud:downloadSample] error:", error);
    return { success: false, error: error.message };
  }
});

// Supprimer un échantillon du cloud
ipcMain.handle("cloud:deleteSample", async (_event, { sampleId }) => {
  try {
    const supabase = await getSupabase();

    // Lister et supprimer les fichiers du storage
    const { data: fileList } = await supabase.storage
      .from(BUCKET_NAME)
      .list(sampleId);

    if (fileList && fileList.length > 0) {
      const filePaths = fileList.map(f => `${sampleId}/${f.name}`);
      await supabase.storage.from(BUCKET_NAME).remove(filePaths);
    }

    // Supprimer les métadonnées
    const { error } = await supabase.from("samples").delete().eq("id", sampleId);
    if (error) throw new Error(error.message);

    return { success: true };
  } catch (error) {
    console.error("[cloud:deleteSample] error:", error);
    return { success: false, error: error.message };
  }
});

// Renommer un echantillon du cloud
ipcMain.handle("cloud:renameSample", async (_event, { sampleId, name }) => {
  try {
    if (!sampleId || !name) {
      throw new Error("Missing sampleId or name");
    }
    const supabase = await getSupabase();
    const { error } = await supabase
      .from("samples")
      .update({ name })
      .eq("id", sampleId);
    if (error) throw new Error(error.message);
    return { success: true };
  } catch (error) {
    console.error("[cloud:renameSample] error:", error);
    return { success: false, error: error.message };
  }
});

// Sauvegarder une bibliothèque de motifs (pas/trot/galop)
ipcMain.handle("cloud:savePhaseMotifs", async (_event, {
  phaseLabel,
  motifs,
  params,
  sourceSample,
}) => {
  try {
    const normalizedPhase = String(phaseLabel || "").trim().toLowerCase();
    if (!["pas", "trot", "galop"].includes(normalizedPhase)) {
      throw new Error("phaseLabel invalide (attendu: pas, trot, galop)");
    }
    if (!Array.isArray(motifs) || motifs.length === 0) {
      throw new Error("Aucun motif à sauvegarder");
    }

    const supabase = await getSupabase();
    const nowIso = new Date().toISOString();

    const rows = motifs
      .map((motif) => {
        const vector = Array.isArray(motif?.motifVector) ? motif.motifVector : null;
        if (!vector || vector.length < 2) return null;
        return {
          id: randomUUID(),
          phase_label: normalizedPhase,
          motif_vector: vector,
          window_size: Number(params?.windowSize || motif?.windowSize || vector.length),
          axis: params?.axis || motif?.axis || "x",
          fmin: Number(params?.fmin ?? motif?.fmin ?? 0),
          fmax: Number(params?.fmax ?? motif?.fmax ?? 0),
          match_threshold: Number(motif?.threshold ?? 2),
          source_rank: Number(motif?.rank ?? 0),
          source_distance: Number(motif?.distance ?? 0),
          occurrence_count: Number(motif?.occurrenceCount ?? 0),
          source_sample: sourceSample || null,
          metadata: motif?.metadata || {},
          created_at: nowIso,
        };
      })
      .filter(Boolean);

    if (!rows.length) {
      throw new Error("Motifs invalides (motifVector manquant)");
    }

    const { data, error } = await supabase
      .from("phase_motifs")
      .insert(rows)
      .select("id");

    if (error) {
      const axisHint = String(error.message || "").includes("phase_motifs_axis_check")
        ? " | Migration SQL: alter table public.phase_motifs drop constraint if exists phase_motifs_axis_check; alter table public.phase_motifs add constraint phase_motifs_axis_check check (axis in ('x','y','z','a'));"
        : "";
      throw new Error(
        `${error.message} (assure-toi que la table 'phase_motifs' existe avec colonnes compatibles)${axisHint}`
      );
    }

    return { success: true, count: rows.length, ids: (data || []).map((d) => d.id) };
  } catch (error) {
    console.error("[cloud:savePhaseMotifs] error:", error);
    return { success: false, error: error.message };
  }
});

// Lister la bibliothèque de motifs
ipcMain.handle("cloud:listPhaseMotifs", async (_event, { phaseLabel, axis } = {}) => {
  try {
    const supabase = await getSupabase();
    let query = supabase
      .from("phase_motifs")
      .select("*")
      .order("occurrence_count", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500);

    const normalizedPhase = String(phaseLabel || "").trim().toLowerCase();
    if (normalizedPhase) query = query.eq("phase_label", normalizedPhase);

    const normalizedAxis = String(axis || "").trim().toLowerCase();
    if (normalizedAxis) query = query.eq("axis", normalizedAxis);

    const { data, error } = await query;
    if (error) {
      throw new Error(
        `${error.message} (assure-toi que la table 'phase_motifs' existe)`
      );
    }
    return { success: true, motifs: data || [] };
  } catch (error) {
    console.error("[cloud:listPhaseMotifs] error:", error);
    return { success: false, error: error.message, motifs: [] };
  }
});

// Supprimer un motif de la bibliothèque
ipcMain.handle("cloud:deletePhaseMotif", async (_event, { motifId }) => {
  try {
    if (!motifId) throw new Error("motifId manquant");
    const supabase = await getSupabase();
    const { error } = await supabase.from("phase_motifs").delete().eq("id", motifId);
    if (error) throw new Error(error.message);
    return { success: true };
  } catch (error) {
    console.error("[cloud:deletePhaseMotif] error:", error);
    return { success: false, error: error.message };
  }
});

// Supprimer tous les motifs de la bibliothèque
ipcMain.handle("cloud:deleteAllPhaseMotifs", async () => {
  try {
    const supabase = await getSupabase();

    const { data: existing, error: listError } = await supabase
      .from("phase_motifs")
      .select("id")
      .limit(5000);
    if (listError) throw new Error(listError.message);

    const ids = (existing || []).map((row) => row.id).filter(Boolean);
    if (!ids.length) return { success: true, count: 0 };

    const { error } = await supabase.from("phase_motifs").delete().in("id", ids);
    if (error) throw new Error(error.message);

    return { success: true, count: ids.length };
  } catch (error) {
    console.error("[cloud:deleteAllPhaseMotifs] error:", error);
    return { success: false, error: error.message };
  }
});
