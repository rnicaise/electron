import { useMemo, useRef, useState, useEffect } from "react";
import Plot from "react-plotly.js";
import Plotly from "plotly.js-dist-min";
import Papa from "papaparse";
import freejumpLogo from "./assets/logo.svg";
import "./App.css";

const formatTime = (seconds) => {
  if (!Number.isFinite(seconds)) return "--:--";
  const minutes = Math.floor(seconds / 60);
  const secs = seconds - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${secs.toFixed(2).padStart(5, "0")}`;
};

const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
};

const resolveKey = (fields, candidates) => {
  if (!fields) return null;
  return candidates.find((key) => fields.includes(key)) || null;
};

const parseDateTimeMs = (dateText, timeText) => {
  if (!dateText || !timeText) return null;
  const [day, month, year] = String(dateText).split("/");
  const [hms, msText] = String(timeText).split(".");
  const [hour, minute, second] = hms.split(":");
  const ms = Number(msText || 0);
  const dt = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour || 0),
    Number(minute || 0),
    Number(second || 0),
    Number.isNaN(ms) ? 0 : ms,
  );
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
};

// Parser les fichiers .dat binaires (format HSD 2.0.0)
const parseDatFiles = async (folderPath, accSensitivity, gyroSensitivity, odrHz) => {
  try {
    const accBuffer = await window.electronAPI.readBinaryFile(`${folderPath}/lsm6dsv16x_acc.dat`);
    const gyroBuffer = await window.electronAPI.readBinaryFile(`${folderPath}/lsm6dsv16x_gyro.dat`);

    if (!accBuffer || !gyroBuffer) {
      return null;
    }

    const dataPoints = [];
    const bytesPerSample = 6;
    const accView = new DataView(accBuffer);
    const gyroView = new DataView(gyroBuffer);

    const numSamples = Math.min(
      Math.floor(accBuffer.byteLength / bytesPerSample),
      Math.floor(gyroBuffer.byteLength / bytesPerSample),
    );

    console.log(`Parsing .dat: ${numSamples} échantillons`);
    console.log(`Taille acc buffer: ${accBuffer.byteLength} bytes, gyro: ${gyroBuffer.byteLength} bytes`);

    for (let i = 0; i < numSamples; i++) {
      const offset = i * bytesPerSample;

      const accX = accView.getInt16(offset, true) * accSensitivity * 1000;
      const accY = accView.getInt16(offset + 2, true) * accSensitivity * 1000;
      const accZ = accView.getInt16(offset + 4, true) * accSensitivity * 1000;

      const gyroX = gyroView.getInt16(offset, true) * gyroSensitivity * 1000;
      const gyroY = gyroView.getInt16(offset + 2, true) * gyroSensitivity * 1000;
      const gyroZ = gyroView.getInt16(offset + 4, true) * gyroSensitivity * 1000;

      const timeS = i / odrHz;

      dataPoints.push({
        timeS,
        accX,
        accY,
        accZ,
        gyroX,
        gyroY,
        gyroZ,
      });
    }

    console.log(`Total: ${dataPoints.length} échantillons parsés`);

    if (!dataPoints.length) {
      return null;
    }

    return {
      times: dataPoints.map((d) => d.timeS),
      accX: dataPoints.map((d) => d.accX),
      accY: dataPoints.map((d) => d.accY),
      accZ: dataPoints.map((d) => d.accZ),
      magnitude: dataPoints.map((d) =>
        Math.sqrt(d.accX * d.accX + d.accY * d.accY + d.accZ * d.accZ),
      ),
      gyroX: dataPoints.map((d) => d.gyroX),
      gyroY: dataPoints.map((d) => d.gyroY),
      gyroZ: dataPoints.map((d) => d.gyroZ),
      sampleRate: odrHz,
    };
  } catch (err) {
    console.error("Erreur lors du parsing des fichiers .dat:", err);
    return null;
  }
};

const parseCsv = (text) => {
  const parsed = Papa.parse(text, {
    header: true,
    skipEmptyLines: true,
  });

  const fields = parsed.meta.fields || [];
  const timestampKey = resolveKey(fields, ["timestamp_ms", "timestamp"]);
  const dateKey = resolveKey(fields, ["dd/mm/yyyy", "date"]);
  const timeKey = resolveKey(fields, ["hh:mm:ss.ms", "time"]);

  const accXKey = resolveKey(fields, ["acc_x_mg", "IMU accX[mg]", "accX[mg]"]);
  const accYKey = resolveKey(fields, ["acc_y_mg", "IMU accY[mg]", "accY[mg]"]);
  const accZKey = resolveKey(fields, ["acc_z_mg", "accZ[mg]"]);

  const gyroXKey = resolveKey(fields, ["gyro_x_mdps", "gyroX[mdps]"]);
  const gyroYKey = resolveKey(fields, ["gyro_y_mdps", "gyroY[mdps]"]);
  const gyroZKey = resolveKey(fields, ["gyro_z_mdps", "gyroZ[mdps]"]);

  const dataPoints = [];

  parsed.data.forEach((row) => {
    let timeMs = null;
    if (
      timestampKey &&
      row[timestampKey] !== undefined &&
      row[timestampKey] !== ""
    ) {
      const ts = Number(row[timestampKey]);
      if (!Number.isNaN(ts)) {
        timeMs = ts;
      }
    }

    if (timeMs === null && dateKey && timeKey) {
      timeMs = parseDateTimeMs(row[dateKey], row[timeKey]);
    }

    if (timeMs === null) return;

    dataPoints.push({
      timeMs,
      accX: accXKey ? Number(row[accXKey]) : null,
      accY: accYKey ? Number(row[accYKey]) : null,
      accZ: accZKey ? Number(row[accZKey]) : null,
      gyroX: gyroXKey ? Number(row[gyroXKey]) : null,
      gyroY: gyroYKey ? Number(row[gyroYKey]) : null,
      gyroZ: gyroZKey ? Number(row[gyroZKey]) : null,
    });
  });

  if (!dataPoints.length) {
    return null;
  }

  dataPoints.sort((a, b) => a.timeMs - b.timeMs);

  const rawTimes = dataPoints.map((d) => d.timeMs);
  const accX = dataPoints.map((d) => d.accX);
  const accY = dataPoints.map((d) => d.accY);
  const accZ = dataPoints.map((d) => d.accZ);
  const gyroX = dataPoints.map((d) => d.gyroX);
  const gyroY = dataPoints.map((d) => d.gyroY);
  const gyroZ = dataPoints.map((d) => d.gyroZ);

  const t0 = rawTimes[0];
  const times = rawTimes.map((t) => (t - t0) / 1000);

  const diffs = times
    .slice(1)
    .map((t, idx) => t - times[idx])
    .filter((t) => t > 0);
  const sampleRate = diffs.length ? 1 / median(diffs) : 0;

  const magnitude = accX.map((ax, i) => {
    const ay = accY[i] || 0;
    const az = accZ[i] || 0;
    return Math.sqrt(ax * ax + ay * ay + az * az);
  });

  return {
    times,
    accX,
    accY,
    accZ,
    magnitude,
    gyroX,
    gyroY,
    gyroZ,
    sampleRate,
  };
};

const toSeconds = (value) => {
  if (value instanceof Date) return value.getTime() / 1000;
  if (typeof value === "number") return value;
  const dt = new Date(value);
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime() / 1000;
};

const isPlainObject = (value) =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const normalizeSamplePath = (rawPath = "") => {
  if (typeof rawPath !== "string" || rawPath.length === 0) return "";
  const replaced = rawPath.replace(/\\/g, "/");
  if (replaced.length <= 1) return replaced;
  return replaced.replace(/\/+$/, "");
};

const deriveSyncInfo = (rawPath) => {
  if (!rawPath) return null;
  const normalized = normalizeSamplePath(rawPath);
  if (!normalized) return null;
  const usesBackslash = rawPath.includes("\\");
  const isCsv = /\.csv$/i.test(normalized);
  const segments = normalized.split("/");
  const sampleKey = segments[segments.length - 1] || normalized;
  const directory = isCsv ? segments.slice(0, -1).join("/") : normalized;
  const syncNormalized = directory ? `${directory}/freejump.json` : "freejump.json";
  const legacyNormalized = isCsv
    ? normalized.replace(/\.csv$/i, ".json")
    : `${normalized}/annotations.json`;
  const convertSlashes = (value) =>
    usesBackslash ? value.replace(/\//g, "\\") : value;

  return {
    sampleKey,
    syncFilePath: convertSlashes(syncNormalized),
    legacyPath: convertSlashes(legacyNormalized),
  };
};

const extractSyncEntry = (content, sampleKey) => {
  if (!isPlainObject(content)) return null;
  if (isPlainObject(content.datasets) && content.datasets[sampleKey]) {
    return content.datasets[sampleKey];
  }
  if (
    Object.prototype.hasOwnProperty.call(content, "annotations") ||
    Object.prototype.hasOwnProperty.call(content, "offset") ||
    Object.prototype.hasOwnProperty.call(content, "csv2Offset")
  ) {
    return content;
  }
  return null;
};

const syncWriteQueues = new Map();

const enqueueSyncWrite = (filePath, task) => {
  if (!filePath) return Promise.resolve();
  const previous = syncWriteQueues.get(filePath) || Promise.resolve();
  const next = (async () => {
    try {
      await previous;
    } catch {
      // Ignore previous errors to keep the queue flowing
    }
    await task();
  })();

  syncWriteQueues.set(filePath, next);

  return next
    .catch((error) => {
      console.error("[freejump] Unable to write sync file:", error);
    })
    .finally(() => {
      if (syncWriteQueues.get(filePath) === next) {
        syncWriteQueues.delete(filePath);
      }
    });
};

const readSyncEntry = async (samplePath) => {
  if (!samplePath || !window.electronAPI?.readJsonFile) return null;
  const info = deriveSyncInfo(samplePath);
  if (!info) return null;

  try {
    const syncContent = await window.electronAPI.readJsonFile(
      info.syncFilePath,
    );
    const entry = extractSyncEntry(syncContent, info.sampleKey);
    if (entry) {
      return entry;
    }
  } catch (error) {
    console.error("[freejump] Unable to read sync file:", error);
  }

  if (!info.legacyPath) return null;

  try {
    return await window.electronAPI.readJsonFile(info.legacyPath);
  } catch (error) {
    console.error("[freejump] Unable to read legacy sync file:", error);
    return null;
  }
};

const writeSyncEntry = async (samplePath, payload) => {
  if (!samplePath || !payload) return;
  const api = window.electronAPI;
  if (!api?.writeJsonFile || !api?.readJsonFile) return;
  const info = deriveSyncInfo(samplePath);
  if (!info?.syncFilePath) return;

  const entry = {
    ...payload,
    sampleKey: info.sampleKey,
    samplePath,
    updatedAt: Date.now(),
  };

  await enqueueSyncWrite(info.syncFilePath, async () => {
    const currentContent = await api.readJsonFile(info.syncFilePath);
    const base = isPlainObject(currentContent) ? currentContent : {};
    const existingDatasets = isPlainObject(base.datasets) ? base.datasets : {};
    const datasets = {
      ...existingDatasets,
      [info.sampleKey]: entry,
    };
    const {
      datasets: _ignored,
      annotations: _legacyAnnotations,
      offset: _legacyOffset,
      csv2Offset: _legacyCsv2Offset,
      ...rest
    } = base;
    const nextContent = {
      ...rest,
      datasets,
      updatedAt: Date.now(),
    };
    await api.writeJsonFile(info.syncFilePath, nextContent);
  });
};

const PHASE_PRESETS = [
  { value: "pas", label: "Pas", color: "rgba(47, 140, 255, 0.18)" },
  { value: "trot", label: "Trot", color: "rgba(255, 196, 46, 0.2)" },
  { value: "galop", label: "Galop", color: "rgba(43, 191, 106, 0.24)" },
  { value: "saut", label: "Saut", color: "rgba(252, 91, 63, 0.22)" },
  {
    value: "transition",
    label: "Transition",
    color: "rgba(139, 123, 255, 0.24)",
  },
  { value: "autre", label: "Autre", color: "rgba(255,255,255,0.14)" },
];

const DEFAULT_PHASE = "galop";
const MIN_INTERVAL_WIDTH = 0.01;

const phaseColorMap = PHASE_PRESETS.reduce((acc, preset) => {
  acc[preset.value] = preset.color;
  return acc;
}, {});

const getPhaseColor = (phaseType) =>
  phaseColorMap[phaseType] || "rgba(255, 255, 255, 0.12)";

const getPhaseLabel = (phaseType) => {
  const preset = PHASE_PRESETS.find((item) => item.value === phaseType);
  return preset ? preset.label : phaseType || "Phase";
};

const createPhaseId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const normalizePhaseEntry = (entry) => {
  if (!entry) return null;

  const rawStart = Number(entry.start ?? entry.time ?? entry.begin);
  const rawEnd = Number(entry.end ?? entry.finish ?? entry.time);

  if (!Number.isFinite(rawStart)) return null;
  let start = rawStart;
  let end = Number.isFinite(rawEnd) ? rawEnd : rawStart + MIN_INTERVAL_WIDTH;
  if (end < start) {
    [start, end] = [end, start];
  }
  if (end - start < MIN_INTERVAL_WIDTH) {
    end = start + MIN_INTERVAL_WIDTH;
  }

  return {
    id: entry.id || createPhaseId(),
    start,
    end,
    phaseType: entry.phaseType || entry.phase || entry.category || DEFAULT_PHASE,
    note:
      typeof entry.note === "string"
        ? entry.note
        : typeof entry.text === "string"
          ? entry.text
          : "",
  };
};

const normalizePhases = (rawEntries) => {
  if (!Array.isArray(rawEntries)) return [];
  return rawEntries
    .map(normalizePhaseEntry)
    .filter(Boolean)
    .sort((a, b) => b.start - a.start);
};

function App() {
  const videoRef = useRef(null);
  const [csvPath, setCsvPath] = useState("");
  const [csvPath2, setCsvPath2] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [series, setSeries] = useState(null);
  const [series2, setSeries2] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [annotations, setAnnotations] = useState([]);
  const [annotations2, setAnnotations2] = useState([]);
  const [phaseType, setPhaseType] = useState(DEFAULT_PHASE);
  const [phaseNote, setPhaseNote] = useState("");
  const [editingPhaseId, setEditingPhaseId] = useState(null);
  const [pendingStart, setPendingStart] = useState(null);
  const [pendingEnd, setPendingEnd] = useState(null);
  const [annotationError, setAnnotationError] = useState("");
  const [error, setError] = useState("");
  const [videoError, setVideoError] = useState("");
  const [videoOffset, setVideoOffset] = useState(0);
  const [videoOffset2, setVideoOffset2] = useState(0);
  const [csv2Offset, setCsv2Offset] = useState(0);
  const [syncGraphTab, setSyncGraphTab] = useState("acc");
  const [visibleAccTraces, setVisibleAccTraces] = useState({
    ax: true,
    ay: true,
    az: true,
    magnitude: true,
  });
  const [visibleGyroTraces, setVisibleGyroTraces] = useState({
    gx: true,
    gy: true,
    gz: true,
  });
  const [visibleAccTraces2, setVisibleAccTraces2] = useState({
    ax: true,
    ay: true,
    az: true,
    magnitude: true,
  });
  const [visibleGyroTraces2, setVisibleGyroTraces2] = useState({
    gx: true,
    gy: true,
    gz: true,
  });

  const timesDate = useMemo(() => {
    if (!series) return [];
    return series.times.map((t) => new Date(t * 1000));
  }, [series]);

  const timesDate2 = useMemo(() => {
    if (!series2) return [];
    return series2.times.map((t) => new Date((t + csv2Offset) * 1000));
  }, [series2, csv2Offset]);

  const duration = useMemo(() => {
    if (!series) return 0;
    return series.times[series.times.length - 1] || 0;
  }, [series]);

  const handleTimeUpdate = () => {
    if (!videoRef.current) return;
    const videoTime = videoRef.current.currentTime || 0;
    const csvTime = videoTime + videoOffset;
    setCurrentTime(csvTime);
  };

  const seekTo = (csvTimeSeconds) => {
    if (!videoRef.current) return;
    const videoTime = csvTimeSeconds - videoOffset;
    const clamped = Math.max(0, Math.min(videoTime, duration));
    videoRef.current.currentTime = clamped;
    setCurrentTime(csvTimeSeconds);
  };

  const clearPhaseDraft = () => {
    setPendingStart(null);
    setPendingEnd(null);
    setPhaseNote("");
    setAnnotationError("");
    setEditingPhaseId(null);
  };

  const markPhaseStart = () => {
    setPendingStart(currentTime);
    setAnnotationError("");
  };

  const markPhaseEnd = () => {
    setPendingEnd(currentTime);
    setAnnotationError("");
  };

  const beginEditingPhase = (entry) => {
    if (!entry) return;
    setEditingPhaseId(entry.id);
    setPhaseType(entry.phaseType || DEFAULT_PHASE);
    setPhaseNote(entry.note || "");
    setPendingStart(typeof entry.start === "number" ? entry.start : null);
    setPendingEnd(typeof entry.end === "number" ? entry.end : null);
    setAnnotationError("");
    if (typeof entry.start === "number") {
      seekTo(entry.start);
    }
  };

  const deleteCurrentPhase = () => {
    if (!editingPhaseId) return;
    setAnnotations((prev) =>
      prev.filter((phase) => phase.id !== editingPhaseId),
    );
    clearPhaseDraft();
  };

  const savePhaseAnnotation = () => {
    setAnnotationError("");
    if (!series) {
      setAnnotationError("Charge un CSV ou dossier .DAT avant d'annoter.");
      return;
    }
    if (pendingStart === null || pendingEnd === null) {
      setAnnotationError("Sélectionne un début et une fin.");
      return;
    }

    let start = pendingStart;
    let end = pendingEnd;
    if (end < start) {
      [start, end] = [end, start];
    }

    if (end - start < MIN_INTERVAL_WIDTH) {
      setAnnotationError("L'intervalle doit durer au moins 0,01s.");
      return;
    }

    const normalizedNote = phaseNote.trim();

    if (editingPhaseId) {
      setAnnotations((prev) =>
        prev
          .map((phase) =>
            phase.id === editingPhaseId
              ? { ...phase, start, end, phaseType, note: normalizedNote }
              : phase,
          )
          .sort((a, b) => b.start - a.start),
      );
      clearPhaseDraft();
      return;
    }

    const entry = {
      id: createPhaseId(),
      start,
      end,
      phaseType,
      note: normalizedNote,
    };

    setAnnotations((prev) => [entry, ...prev].sort((a, b) => b.start - a.start));
    clearPhaseDraft();
  };

  // Mise à jour du marqueur quand l'offset change
  useEffect(() => {
    if (!videoRef.current) return;
    const videoTime = videoRef.current.currentTime || 0;
    const csvTime = videoTime + videoOffset;
    setCurrentTime(csvTime);
  }, [videoOffset]);

  // Sauvegarde automatique des métadonnées dans freejump.json (CSV / DAT principal)
  useEffect(() => {
    if (!csvPath) return;
    writeSyncEntry(csvPath, {
      offset: videoOffset,
      annotations,
    });
  }, [annotations, videoOffset, csvPath]);

  // Sauvegarde automatique pour le second CSV (annotations, offset vidéo et offset entre CSV)
  useEffect(() => {
    if (!csvPath2) return;
    writeSyncEntry(csvPath2, {
      offset: videoOffset2,
      annotations: annotations2,
      csv2Offset,
    });
  }, [annotations2, videoOffset2, csvPath2, csv2Offset]);

  const loadCsv = async () => {
    setError("");
    const filePath = await window.electronAPI?.openCsv();
    if (!filePath) return;
    const text = await window.electronAPI.readFile(filePath);
    const parsed = parseCsv(text);
    if (!parsed) {
      setError("Impossible de parser le CSV. Vérifie le format.");
      return;
    }
    setCsvPath(filePath);
    setSeries(parsed);
    setCurrentTime(0);
    clearPhaseDraft();
    setPhaseType(DEFAULT_PHASE);
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }

    // Charger les annotations et l'offset associés
    const savedData = await readSyncEntry(filePath);
    if (savedData?.annotations && Array.isArray(savedData.annotations)) {
      setAnnotations(normalizePhases(savedData.annotations));
      setVideoOffset(
        typeof savedData.offset === "number" ? savedData.offset : 0,
      );
    } else if (Array.isArray(savedData)) {
      // Ancien format (compatibilité)
      setAnnotations(normalizePhases(savedData));
      setVideoOffset(0);
    } else {
      setAnnotations([]);
      setVideoOffset(0);
    }
  };

  const loadCsv2 = async () => {
    setError("");
    const filePath = await window.electronAPI?.openCsv();
    if (!filePath) return;
    const text = await window.electronAPI.readFile(filePath);
    const parsed = parseCsv(text);
    if (!parsed) {
      setError("Impossible de parser le CSV 2. Vérifie le format.");
      return;
    }
    setCsvPath2(filePath);
    setSeries2(parsed);

    // Charger les annotations et les offsets associés
    const savedData = await readSyncEntry(filePath);
    if (savedData?.annotations && Array.isArray(savedData.annotations)) {
      setAnnotations2(normalizePhases(savedData.annotations));
      setVideoOffset2(
        typeof savedData.offset === "number" ? savedData.offset : 0,
      );
      setCsv2Offset(
        typeof savedData.csv2Offset === "number" ? savedData.csv2Offset : 0,
      );
    } else if (Array.isArray(savedData)) {
      // Ancien format (compatibilité)
      setAnnotations2(normalizePhases(savedData));
      setVideoOffset2(0);
      setCsv2Offset(0);
    } else {
      setAnnotations2([]);
      setVideoOffset2(0);
      setCsv2Offset(0);
    }
  };

  const loadDatFolder = async () => {
    setError("");
    const folderPath = await window.electronAPI?.openFolder();
    if (!folderPath) return;
    
    // Lire device_config.json pour obtenir la sensibilité et le sample rate
    const configPath = `${folderPath}/device_config.json`;
    const configText = await window.electronAPI.readFile(configPath);
    
    if (!configText) {
      setError("Impossible de lire device_config.json dans le dossier.");
      return;
    }
    
    const config = JSON.parse(configText);
    const devices = config.devices || [];
    
    // Table ODR (index -> Hz)
    const odrTable = [7.5, 15, 30, 60, 120, 240, 480, 960, 1920, 3840, 7680];
    
    // Trouver les composants acc et gyro
    let accSensitivity = 0.000488; // Valeur par défaut
    let gyroSensitivity = 0.14; // Valeur par défaut
    let odrHz = 7680; // Valeur par défaut
    
    for (const device of devices) {
      const components = device.components || [];
      for (const comp of components) {
        if (comp.lsm6dsv16x_acc) {
          accSensitivity = comp.lsm6dsv16x_acc.sensitivity || accSensitivity;
          const odrIndex = comp.lsm6dsv16x_acc.odr;
          if (odrIndex !== undefined && odrTable[odrIndex]) {
            odrHz = odrTable[odrIndex];
          }
        }
        if (comp.lsm6dsv16x_gyro) {
          gyroSensitivity = comp.lsm6dsv16x_gyro.sensitivity || gyroSensitivity;
        }
      }
    }
    
    console.log(`ODR: ${odrHz} Hz, Acc sensitivity: ${accSensitivity}, Gyro sensitivity: ${gyroSensitivity}`);
    
    const parsed = await parseDatFiles(folderPath, accSensitivity, gyroSensitivity, odrHz);
    
    if (!parsed) {
      setError("Impossible de parser les fichiers .dat. Vérifie le format.");
      return;
    }
    
    setCsvPath(folderPath);
    setSeries(parsed);
    setCurrentTime(0);
    clearPhaseDraft();
    setPhaseType(DEFAULT_PHASE);
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }

    // Charger les annotations et l'offset associés
    const savedData = await readSyncEntry(folderPath);
    if (savedData?.annotations && Array.isArray(savedData.annotations)) {
      setAnnotations(normalizePhases(savedData.annotations));
      setVideoOffset(
        typeof savedData.offset === "number" ? savedData.offset : 0,
      );
    } else if (Array.isArray(savedData)) {
      setAnnotations(normalizePhases(savedData));
      setVideoOffset(0);
    } else {
      setAnnotations([]);
      setVideoOffset(0);
    }
  };

  const loadVideo = async () => {
    setError("");
    setVideoError("");
    if (!window.electronAPI?.openVideo || !window.electronAPI?.toMediaUrl) {
      setVideoError(
        "Electron API indisponible. Lance l’app via npm run electron:dev.",
      );
      return;
    }
    const filePath = await window.electronAPI.openVideo();
    if (!filePath) return;
    console.log("[App] filePath:", filePath);
    const mediaUrl = await window.electronAPI.toMediaUrl(filePath);
    console.log("[App] mediaUrl:", mediaUrl);
    if (!mediaUrl) {
      setVideoError("Impossible de créer une URL vidéo.");
      return;
    }
    setVideoPath(mediaUrl);
    setCurrentTime(0);
    if (videoRef.current) {
      videoRef.current.load();
    }
  };

  const accPlotData = useMemo(() => {
    if (!series) return [];
    const traces = [];

    if (visibleAccTraces.ax) {
      traces.push({
        x: timesDate,
        y: series.accX,
        name: "ax",
        mode: "lines",
        line: { color: "#2f8cff", width: 1 },
      });
    }

    if (visibleAccTraces.ay) {
      traces.push({
        x: timesDate,
        y: series.accY,
        name: "ay",
        mode: "lines",
        line: { color: "#00c2b2", width: 1 },
      });
    }

    if (visibleAccTraces.az) {
      traces.push({
        x: timesDate,
        y: series.accZ,
        name: "az",
        mode: "lines",
        line: { color: "#f5b73b", width: 1 },
      });
    }

    if (visibleAccTraces.magnitude) {
      traces.push({
        x: timesDate,
        y: series.magnitude,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series, timesDate, visibleAccTraces]);

  // Données pour le graphique acc du CSV 2
  const accPlotData2 = useMemo(() => {
    if (!series2) return [];
    const traces = [];

    if (visibleAccTraces2.ax) {
      traces.push({
        x: timesDate2,
        y: series2.accX,
        name: "ax",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleAccTraces2.ay) {
      traces.push({
        x: timesDate2,
        y: series2.accY,
        name: "ay",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleAccTraces2.az) {
      traces.push({
        x: timesDate2,
        y: series2.accZ,
        name: "az",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }

    if (visibleAccTraces2.magnitude) {
      const magnitude = series2.accX.map((ax, i) => {
        const ay = series2.accY[i];
        const az = series2.accZ[i];
        return Math.sqrt(ax * ax + ay * ay + az * az);
      });
      traces.push({
        x: timesDate2,
        y: magnitude,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series2, timesDate2, visibleAccTraces2]);

  const gyroPlotData = useMemo(() => {
    if (!series) return [];
    const traces = [];

    if (visibleGyroTraces.gx) {
      traces.push({
        x: timesDate,
        y: series.gyroX,
        name: "gx",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleGyroTraces.gy) {
      traces.push({
        x: timesDate,
        y: series.gyroY,
        name: "gy",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleGyroTraces.gz) {
      traces.push({
        x: timesDate,
        y: series.gyroZ,
        name: "gz",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }

    return traces;
  }, [series, timesDate, visibleGyroTraces]);

  // Données pour le graphique gyro du CSV 2
  const gyroPlotData2 = useMemo(() => {
    if (!series2) return [];
    const traces = [];

    if (visibleGyroTraces2.gx) {
      traces.push({
        x: timesDate2,
        y: series2.gyroX,
        name: "gx",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleGyroTraces2.gy) {
      traces.push({
        x: timesDate2,
        y: series2.gyroY,
        name: "gy",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleGyroTraces2.gz) {
      traces.push({
        x: timesDate2,
        y: series2.gyroZ,
        name: "gz",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }

    return traces;
  }, [series2, timesDate2, visibleGyroTraces2]);

  // Données alignées pour la comparaison (optimisé)
  const alignedData = useMemo(() => {
    if (!series || !series2) return null;

    // Interpolation linéaire rapide
    const interpolate = (targetTime, times, values) => {
      if (targetTime <= times[0]) return values[0];
      if (targetTime >= times[times.length - 1])
        return values[values.length - 1];

      // Recherche binaire pour trouver l'index
      let left = 0;
      let right = times.length - 1;
      while (right - left > 1) {
        const mid = Math.floor((left + right) / 2);
        if (times[mid] <= targetTime) {
          left = mid;
        } else {
          right = mid;
        }
      }

      // Interpolation linéaire
      const t0 = times[left];
      const t1 = times[right];
      const v0 = values[left];
      const v1 = values[right];
      const alpha = (targetTime - t0) / (t1 - t0);
      return v0 + alpha * (v1 - v0);
    };

    const mag1 = [];
    const mag2Aligned = [];
    const timesAligned = [];

    // Sous-échantillonner pour la corrélation (max 2000 points)
    const step = Math.max(1, Math.floor(series.times.length / 2000));

    for (let i = 0; i < series.times.length; i += step) {
      const t1 = series.times[i];
      const m1 = series.magnitude[i];
      // Appliquer l'offset CSV2 lors de l'interpolation
      const m2 = interpolate(t1 - csv2Offset, series2.times, series2.magnitude);

      mag1.push(m1);
      mag2Aligned.push(m2);
      timesAligned.push(t1);
    }

    return { mag1, mag2Aligned, timesAligned };
  }, [series, series2, csv2Offset]);

  // Données de différence (optimisé)
  const differenceData = useMemo(() => {
    if (!alignedData || !series) return [];

    return alignedData.timesAligned.map(
      (t, i) => alignedData.mag1[i] - alignedData.mag2Aligned[i],
    );
  }, [alignedData, series]);

  const markerShape = useMemo(() => {
    const markerX = new Date(currentTime * 1000);
    return {
      type: "line",
      x0: markerX,
      x1: markerX,
      y0: 0,
      y1: 1,
      yref: "paper",
      line: { color: "#ff4d4f", width: 1.5, dash: "dot" },
    };
  }, [currentTime]);

  const intervalPhases = useMemo(() => {
    return annotations.filter(
      (phase) =>
        typeof phase.start === "number" &&
        typeof phase.end === "number" &&
        phase.end > phase.start,
    );
  }, [annotations]);

  const phaseShapes = useMemo(() => {
    return intervalPhases.map((phase) => ({
      type: "rect",
      xref: "x",
      x0: new Date(phase.start * 1000),
      x1: new Date(phase.end * 1000),
      yref: "paper",
      y0: 0,
      y1: 1,
      fillcolor: getPhaseColor(phase.phaseType),
      opacity: 0.28,
      line: { width: 0 },
      layer: "below",
    }));
  }, [intervalPhases]);

  const phaseLayoutAnnotations = useMemo(() => {
    return intervalPhases.map((phase) => ({
      x: new Date(((phase.start + phase.end) / 2) * 1000),
      y: 1.02,
      xref: "x",
      yref: "paper",
      text: getPhaseLabel(phase.phaseType),
      showarrow: false,
      font: { color: "#cdd6e5", size: 11 },
      align: "center",
      bgcolor: "rgba(0,0,0,0)",
    }));
  }, [intervalPhases]);

  const shapesWithMarker = useMemo(() => {
    return [...phaseShapes, markerShape];
  }, [phaseShapes, markerShape]);

  const pendingDuration = useMemo(() => {
    if (pendingStart === null || pendingEnd === null) return 0;
    return Math.abs(pendingEnd - pendingStart);
  }, [pendingStart, pendingEnd]);

  const isEditingPhase = Boolean(editingPhaseId);

  const plotLayoutBase = useMemo(() => {
    return {
      margin: { l: 50, r: 20, t: 36, b: 40 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(8,13,20,0.85)",
      xaxis: {
        type: "date",
        tickformat: "%M:%S.%L",
        title: "Temps (mm:ss)",
        gridcolor: "rgba(255,255,255,0.12)",
        color: "#cdd6e5",
        showgrid: true,
        zeroline: false,
        nticks: 20,
      },
      yaxis: {
        gridcolor: "rgba(255,255,255,0.12)",
        color: "#cdd6e5",
        showgrid: true,
        zeroline: true,
        zerolinecolor: "rgba(255,255,255,0.15)",
        nticks: 15,
      },
      legend: {
        orientation: "h",
        yanchor: "bottom",
        y: 1.02,
        xanchor: "right",
        x: 1,
        font: { color: "#cdd6e5" },
      },
    };
  }, []);

  const onPlotClick = (event) => {
    const point = event?.points?.[0];
    if (!point) return;
    seekTo(toSeconds(point.x));
  };

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand-block">
          <img
            src={freejumpLogo}
            alt="Freejump"
            className="brand-logo"
            draggable={false}
          />
          <div>
          <p className="eyebrow">Freejump Motion Lab</p>
          <h1>Analyse synchronisée</h1>
          <p className="subtitle">
            Vidéo + IMU synchronisées, clic direct pour explorer les moments
            clés.
          </p>
          </div>
        </div>
        <div className="stat-grid">
          <div className="stat">
            <span>Durée</span>
            <strong>{formatTime(duration)}</strong>
          </div>
          <div className="stat">
            <span>Échantillonnage</span>
            <strong>
              {series ? `${series.sampleRate.toFixed(1)} Hz` : "—"}
            </strong>
          </div>
          <div className="stat">
            <span>Curseur</span>
            <strong>{formatTime(currentTime)}</strong>
          </div>
        </div>
      </header>

      <div className="app-body">
        <aside className="panel">
          <div className="panel-section">
            <h2>Sources</h2>
            <div
              style={{ display: "flex", flexDirection: "column", gap: "8px" }}
            >
              <button
                className="primary"
                onClick={loadCsv}
                style={{ width: "100%" }}
              >
                Charger CSV 1
              </button>
              <button
                className="primary"
                onClick={loadDatFolder}
                style={{ width: "100%", backgroundColor: "#8c7bff", borderColor: "#8c7bff" }}
              >
                Charger Dossier .DAT
              </button>
              <button
                className="primary"
                onClick={loadCsv2}
                style={{ width: "100%", backgroundColor: "#2bbf6a", borderColor: "#2bbf6a" }}
              >
                Charger CSV 2
              </button>
              <button
                className="ghost"
                onClick={loadVideo}
                style={{ width: "100%" }}
              >
                Charger une vidéo
              </button>
            </div>
            <div
              style={{
                marginTop: "12px",
                fontSize: "11px",
                color: "var(--muted)",
                display: "flex",
                flexDirection: "column",
                gap: "4px",
              }}
            >
              {csvPath && <div>CSV 1: {csvPath.split("/").pop()}</div>}
              {csvPath2 && <div>CSV 2: {csvPath2.split("/").pop()}</div>}
              {videoPath && <div>{videoPath.split("/").pop()}</div>}
            </div>
            {error && <div className="error">{error}</div>}
          </div>

          <div className="panel-section">
            <h2>Synchronisation</h2>
            <p
              style={{
                fontSize: "13px",
                color: "#8b95a7",
                marginBottom: "12px",
              }}
            >
              Ajuste le décalage si la vidéo et les données ne sont pas
              alignées.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                className="ghost"
                onClick={() => setVideoOffset((prev) => prev - 0.1)}
                style={{ padding: "6px 12px" }}
              >
                − 0.1s
              </button>
              <button
                className="ghost"
                onClick={() => setVideoOffset((prev) => prev - 1)}
                style={{ padding: "6px 12px" }}
              >
                − 1s
              </button>
              <div
                style={{
                  flex: 1,
                  textAlign: "center",
                  fontWeight: "bold",
                  fontSize: "15px",
                  color: videoOffset === 0 ? "#8b95a7" : "#2f8cff",
                }}
              >
                {videoOffset >= 0 ? "+" : ""}
                {videoOffset.toFixed(1)}s
              </div>
              <button
                className="ghost"
                onClick={() => setVideoOffset((prev) => prev + 1)}
                style={{ padding: "6px 12px" }}
              >
                + 1s
              </button>
              <button
                className="ghost"
                onClick={() => setVideoOffset((prev) => prev + 0.1)}
                style={{ padding: "6px 12px" }}
              >
                + 0.1s
              </button>
            </div>
            <button
              className="ghost"
              onClick={() => setVideoOffset(0)}
              style={{ width: "100%", marginTop: "8px", fontSize: "12px" }}
            >
              Réinitialiser
            </button>
          </div>

          {series2 && (
            <div className="panel-section">
              <h2>Synchronisation CSV 2</h2>
              <p
                style={{
                  fontSize: "13px",
                  color: "#8b95a7",
                  marginBottom: "12px",
                }}
              >
                Ajuste le décalage temporel du CSV 2 par rapport au CSV 1 pour aligner les signaux.
              </p>
              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <button
                  className="ghost"
                  onClick={() => setCsv2Offset((prev) => prev - 0.1)}
                  style={{ padding: "6px 12px" }}
                >
                  − 0.1s
                </button>
                <button
                  className="ghost"
                  onClick={() => setCsv2Offset((prev) => prev - 1)}
                  style={{ padding: "6px 12px" }}
                >
                  − 1s
                </button>
                <div
                  style={{
                    flex: 1,
                    textAlign: "center",
                    fontWeight: "bold",
                    fontSize: "15px",
                    color: csv2Offset === 0 ? "#8b95a7" : "#2bbf6a",
                  }}
                >
                  {csv2Offset >= 0 ? "+" : ""}
                  {csv2Offset.toFixed(1)}s
                </div>
                <button
                  className="ghost"
                  onClick={() => setCsv2Offset((prev) => prev + 1)}
                  style={{ padding: "6px 12px" }}
                >
                  + 1s
                </button>
                <button
                  className="ghost"
                  onClick={() => setCsv2Offset((prev) => prev + 0.1)}
                  style={{ padding: "6px 12px" }}
                >
                  + 0.1s
                </button>
              </div>
              <button
                className="ghost"
                onClick={() => setCsv2Offset(0)}
                style={{ width: "100%", marginTop: "8px", fontSize: "12px" }}
              >
                Réinitialiser
              </button>
            </div>
          )}

          <div className="panel-section">
            <h2>Phases</h2>
            {isEditingPhase && (
              <div className="editing-banner">
                Modification de la phase sélectionnée
              </div>
            )}
            <div className="annotation-form">
              <label className="form-label" htmlFor="phase-type">
                Type de phase
              </label>
              <select
                id="phase-type"
                value={phaseType}
                onChange={(event) => setPhaseType(event.target.value)}
              >
                {PHASE_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
              </select>

              <label className="form-label" htmlFor="phase-note">
                Notes (optionnel)
              </label>
              <textarea
                id="phase-note"
                value={phaseNote}
                placeholder="Ajoute un commentaire sur la posture, l'impulsion, etc."
                onChange={(event) => setPhaseNote(event.target.value)}
              />

              <div className="phase-time-grid">
                <div className="phase-time-block">
                  <span className="muted">Début</span>
                  <strong>
                    {pendingStart === null ? "--:--" : formatTime(pendingStart)}
                  </strong>
                  <button
                    className="ghost"
                    onClick={markPhaseStart}
                    disabled={!series}
                  >
                    Marquer ({formatTime(currentTime)})
                  </button>
                </div>
                <div className="phase-time-block">
                  <span className="muted">Fin</span>
                  <strong>
                    {pendingEnd === null ? "--:--" : formatTime(pendingEnd)}
                  </strong>
                  <button
                    className="ghost"
                    onClick={markPhaseEnd}
                    disabled={!series}
                  >
                    Marquer ({formatTime(currentTime)})
                  </button>
                </div>
              </div>

              <div className="phase-form-footer">
                <div className="phase-duration">
                  Durée :
                  <span>
                    {pendingDuration > 0 ? `${pendingDuration.toFixed(2)}s` : "—"}
                  </span>
                </div>
                <div className="phase-actions">
                  <button className="ghost" onClick={clearPhaseDraft}>
                    {isEditingPhase ? "Annuler" : "Effacer"}
                  </button>
                  {isEditingPhase && (
                    <button
                      className="danger"
                      onClick={deleteCurrentPhase}
                    >
                      Supprimer
                    </button>
                  )}
                  <button
                    className="primary"
                    onClick={savePhaseAnnotation}
                    disabled={!series}
                  >
                    {isEditingPhase ? "Mettre à jour" : "Ajouter la phase"}
                  </button>
                </div>
              </div>
              {annotationError && (
                <p className="form-error">{annotationError}</p>
              )}
            </div>
            <div className="annotation-list">
              {annotations.length === 0 && (
                <p className="muted">Aucune phase enregistrée pour l'instant.</p>
              )}
              {annotations.map((entry) => {
                const duration = Math.max(
                  0,
                  (entry.end ?? 0) - (entry.start ?? 0),
                );
                const isActive = editingPhaseId === entry.id;
                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    className={`annotation-item${isActive ? " is-editing" : ""}`}
                    onClick={() => beginEditingPhase(entry)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        beginEditingPhase(entry);
                      }
                    }}
                  >
                    <div className="annotation-item-header">
                      <span
                        className="phase-chip"
                        style={{ backgroundColor: getPhaseColor(entry.phaseType) }}
                      >
                        {getPhaseLabel(entry.phaseType)}
                      </span>
                      <span className="annotation-range">
                        {formatTime(entry.start)} → {formatTime(entry.end)}
                      </span>
                    </div>
                    <div className="annotation-meta">
                      <span>{duration.toFixed(2)}s</span>
                      <span
                        className="annotation-link"
                        role="button"
                        tabIndex={0}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (typeof entry.start === "number") {
                            seekTo(entry.start);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            event.stopPropagation();
                            if (typeof entry.start === "number") {
                              seekTo(entry.start);
                            }
                          }
                        }}
                      >
                        Aller au début
                      </span>
                    </div>
                    {entry.note && <p>{entry.note}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        <main className="main">
          {series && videoPath ? (
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: "18px",
              }}
            >
              <section className="video-card" style={{ margin: 0 }}>
                <div className="video-shell">
                  <video
                    ref={videoRef}
                    src={videoPath || undefined}
                    controls
                    onTimeUpdate={handleTimeUpdate}
                    onError={() =>
                      setVideoError(
                        "Impossible de lire la vidéo. Vérifie le format ou le chemin.",
                      )
                    }
                  />
                </div>
                {videoError && <div className="error">{videoError}</div>}
              </section>

              <section className="plot-card" style={{ margin: 0 }}>
                <div className="plot-header">
                  <h3>Synchronisation</h3>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button
                      className={syncGraphTab === "acc" ? "primary" : "ghost"}
                      onClick={() => setSyncGraphTab("acc")}
                      style={{ padding: "4px 12px", fontSize: "13px" }}
                    >
                      Accéléromètre
                    </button>
                    <button
                      className={syncGraphTab === "gyro" ? "primary" : "ghost"}
                      onClick={() => setSyncGraphTab("gyro")}
                      style={{ padding: "4px 12px", fontSize: "13px" }}
                    >
                      Gyroscope
                    </button>
                  </div>
                </div>
                <Plot
                  data={syncGraphTab === "acc" ? accPlotData : gyroPlotData}
                  layout={{
                    ...plotLayoutBase,
                    title: { text: "", font: { color: "#e8edf8", size: 14 } },
                    shapes: shapesWithMarker,
                    annotations: phaseLayoutAnnotations,
                    margin: { l: 50, r: 20, t: 10, b: 40 },
                  }}
                  config={{ displaylogo: false, responsive: true }}
                  onClick={onPlotClick}
                  style={{ width: "100%", height: "100%" }}
                  useResizeHandler
                  plotly={Plotly}
                />
              </section>
            </div>
          ) : (
            <section className="video-card">
              <div className="video-shell">
                <video
                  ref={videoRef}
                  src={videoPath || undefined}
                  controls
                  onTimeUpdate={handleTimeUpdate}
                  onError={() =>
                    setVideoError(
                      "Impossible de lire la vidéo. Vérifie le format ou le chemin.",
                    )
                  }
                />
              </div>
              {videoError && <div className="error">{videoError}</div>}
            </section>
          )}

          {/* Graphiques côte à côte si 2 CSV chargés, sinon graphiques pleine largeur */}
          {series2 && series ? (
            <>
              {/* Graphique combiné avec les deux courbes superposées */}
              <section className="plot-card">
                <div className="plot-header">
                  <h3>Comparaison des magnitudes (Saddle vs Vest)</h3>
                  <div style={{ fontSize: "12px", color: "#8b95a7" }}>
                    <span style={{ color: "#ff4757", fontWeight: "600" }}>
                      ■
                    </span>{" "}
                    CSV 1
                    <span
                      style={{
                        marginLeft: "16px",
                        color: "#2bbf6a",
                        fontWeight: "600",
                      }}
                    >
                      ■
                    </span>{" "}
                    CSV 2
                  </div>
                </div>
                <Plot
                  data={[
                    {
                      x: timesDate,
                      y: series.magnitude,
                      name: "CSV 1 (Saddle)",
                      mode: "lines",
                      line: { color: "#ff4757", width: 2 },
                    },
                    {
                      x: timesDate2,
                      y: series2.magnitude,
                      name: "CSV 2 (Vest)",
                      mode: "lines",
                      line: { color: "#2bbf6a", width: 2 },
                    },
                  ]}
                  layout={{
                    ...plotLayoutBase,
                    title: { text: "", font: { color: "#e8edf8", size: 16 } },
                    shapes: shapesWithMarker,
                    annotations: phaseLayoutAnnotations,
                    margin: { l: 50, r: 20, t: 10, b: 40 },
                  }}
                  config={{ displaylogo: false, responsive: true }}
                  onClick={onPlotClick}
                  style={{ width: "100%", height: "320px" }}
                  useResizeHandler
                  plotly={Plotly}
                />
              </section>

              {/* Graphique de corrélation et différence */}
              <section className="plot-card">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "18px",
                    height: "100%",
                  }}
                >
                  <div>
                    <div className="plot-header">
                      <h3>Différence (CSV 1 - CSV 2)</h3>
                    </div>
                    <Plot
                      data={[
                        {
                          x:
                            alignedData?.timesAligned.map(
                              (t) => new Date(t * 1000),
                            ) || [],
                          y: differenceData,
                          name: "Différence",
                          mode: "lines",
                          line: { color: "#2f8cff", width: 1.5 },
                          fill: "tozeroy",
                          fillcolor: "rgba(47, 140, 255, 0.2)",
                        },
                      ]}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        shapes: [
                          markerShape,
                          {
                            type: "line",
                            x0: 0,
                            x1: 1,
                            xref: "paper",
                            y0: 0,
                            y1: 0,
                            line: { color: "rgba(255,255,255,0.3)", width: 1 },
                          },
                        ],
                        margin: { l: 50, r: 20, t: 10, b: 40 },
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      onClick={onPlotClick}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>

                  <div>
                    <div className="plot-header">
                      <h3>Corrélation CSV 1 vs CSV 2</h3>
                    </div>
                    <Plot
                      data={[
                        {
                          x: alignedData?.mag1 || [],
                          y: alignedData?.mag2Aligned || [],
                          mode: "markers",
                          type: "scatter",
                          marker: {
                            color: alignedData?.timesAligned || [],
                            colorscale: "Viridis",
                            size: 3,
                            opacity: 0.6,
                            showscale: false,
                          },
                          name: "Points",
                        },
                        {
                          x: [
                            0,
                            Math.max(
                              ...(alignedData?.mag1 || [0]),
                              ...(alignedData?.mag2Aligned || [0]),
                            ),
                          ],
                          y: [
                            0,
                            Math.max(
                              ...(alignedData?.mag1 || [0]),
                              ...(alignedData?.mag2Aligned || [0]),
                            ),
                          ],
                          mode: "lines",
                          line: {
                            color: "rgba(255,255,255,0.3)",
                            dash: "dash",
                            width: 1,
                          },
                          name: "y=x",
                          showlegend: false,
                        },
                      ]}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        xaxis: {
                          ...plotLayoutBase.xaxis,
                          title: "CSV 1 Magnitude (mg)",
                          type: "linear",
                          tickformat: undefined,
                        },
                        yaxis: {
                          ...plotLayoutBase.yaxis,
                          title: "CSV 2 Magnitude (mg)",
                        },
                        margin: { l: 60, r: 20, t: 10, b: 50 },
                        shapes: [],
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>
                </div>
              </section>

              {/* Graphiques détaillés séparés */}
              <section className="plot-card">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "18px",
                    height: "100%",
                  }}
                >
                  <div>
                    <div className="plot-header">
                      <h3>Accélération CSV 1 (mg)</h3>
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          fontSize: "12px",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces.ax}
                            onChange={(e) =>
                              setVisibleAccTraces((prev) => ({
                                ...prev,
                                ax: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#fc5b3f" }}>ax</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces.ay}
                            onChange={(e) =>
                              setVisibleAccTraces((prev) => ({
                                ...prev,
                                ay: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#8c7bff" }}>ay</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces.az}
                            onChange={(e) =>
                              setVisibleAccTraces((prev) => ({
                                ...prev,
                                az: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#2bbf6a" }}>az</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces.magnitude}
                            onChange={(e) =>
                              setVisibleAccTraces((prev) => ({
                                ...prev,
                                magnitude: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#ff4757", fontWeight: "600" }}>
                            magnitude
                          </span>
                        </label>
                      </div>
                    </div>
                    <Plot
                      data={accPlotData}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        shapes: shapesWithMarker,
                        annotations: phaseLayoutAnnotations,
                        margin: { l: 50, r: 20, t: 10, b: 40 },
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      onClick={onPlotClick}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>

                  <div>
                    <div className="plot-header">
                      <h3>Accélération CSV 2 (mg)</h3>
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          fontSize: "12px",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces2.ax}
                            onChange={(e) =>
                              setVisibleAccTraces2((prev) => ({
                                ...prev,
                                ax: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#fc5b3f" }}>ax</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces2.ay}
                            onChange={(e) =>
                              setVisibleAccTraces2((prev) => ({
                                ...prev,
                                ay: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#8c7bff" }}>ay</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces2.az}
                            onChange={(e) =>
                              setVisibleAccTraces2((prev) => ({
                                ...prev,
                                az: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#2bbf6a" }}>az</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleAccTraces2.magnitude}
                            onChange={(e) =>
                              setVisibleAccTraces2((prev) => ({
                                ...prev,
                                magnitude: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#ff4757", fontWeight: "600" }}>
                            magnitude
                          </span>
                        </label>
                      </div>
                    </div>
                    <Plot
                      data={accPlotData2}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        shapes: shapesWithMarker,
                        annotations: phaseLayoutAnnotations,
                        margin: { l: 50, r: 20, t: 10, b: 40 },
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      onClick={onPlotClick}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>
                </div>
              </section>

              <section className="plot-card">
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "18px",
                    height: "100%",
                  }}
                >
                  <div>
                    <div className="plot-header">
                      <h3>Gyroscope CSV 1 (mdps)</h3>
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          fontSize: "12px",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces.gx}
                            onChange={(e) =>
                              setVisibleGyroTraces((prev) => ({
                                ...prev,
                                gx: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#fc5b3f" }}>gx</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces.gy}
                            onChange={(e) =>
                              setVisibleGyroTraces((prev) => ({
                                ...prev,
                                gy: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#8c7bff" }}>gy</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces.gz}
                            onChange={(e) =>
                              setVisibleGyroTraces((prev) => ({
                                ...prev,
                                gz: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#2bbf6a" }}>gz</span>
                        </label>
                      </div>
                    </div>
                    <Plot
                      data={gyroPlotData}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        shapes: shapesWithMarker,
                        annotations: phaseLayoutAnnotations,
                        margin: { l: 50, r: 20, t: 10, b: 40 },
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      onClick={onPlotClick}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>

                  <div>
                    <div className="plot-header">
                      <h3>Gyroscope CSV 2 (mdps)</h3>
                      <div
                        style={{
                          display: "flex",
                          gap: "12px",
                          fontSize: "12px",
                        }}
                      >
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces2.gx}
                            onChange={(e) =>
                              setVisibleGyroTraces2((prev) => ({
                                ...prev,
                                gx: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#fc5b3f" }}>gx</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces2.gy}
                            onChange={(e) =>
                              setVisibleGyroTraces2((prev) => ({
                                ...prev,
                                gy: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#8c7bff" }}>gy</span>
                        </label>
                        <label
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "4px",
                            cursor: "pointer",
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={visibleGyroTraces2.gz}
                            onChange={(e) =>
                              setVisibleGyroTraces2((prev) => ({
                                ...prev,
                                gz: e.target.checked,
                              }))
                            }
                          />
                          <span style={{ color: "#2bbf6a" }}>gz</span>
                        </label>
                      </div>
                    </div>
                    <Plot
                      data={gyroPlotData2}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        shapes: shapesWithMarker,
                        annotations: phaseLayoutAnnotations,
                        margin: { l: 50, r: 20, t: 10, b: 40 },
                      }}
                      config={{ displaylogo: false, responsive: true }}
                      onClick={onPlotClick}
                      style={{ width: "100%", height: "320px" }}
                      useResizeHandler
                      plotly={Plotly}
                    />
                  </div>
                </div>
              </section>
            </>
          ) : series ? (
            <>
              <section className="plot-card">
                <div className="plot-header">
                  <h3>Accélération (mg)</h3>
                  <div
                    style={{ display: "flex", gap: "12px", fontSize: "12px" }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleAccTraces.ax}
                        onChange={(e) =>
                          setVisibleAccTraces((prev) => ({
                            ...prev,
                            ax: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#2f8cff" }}>ax</span>
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleAccTraces.ay}
                        onChange={(e) =>
                          setVisibleAccTraces((prev) => ({
                            ...prev,
                            ay: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#00c2b2" }}>ay</span>
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleAccTraces.az}
                        onChange={(e) =>
                          setVisibleAccTraces((prev) => ({
                            ...prev,
                            az: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#f5b73b" }}>az</span>
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleAccTraces.magnitude}
                        onChange={(e) =>
                          setVisibleAccTraces((prev) => ({
                            ...prev,
                            magnitude: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#ff4757", fontWeight: "600" }}>
                        magnitude
                      </span>
                    </label>
                  </div>
                </div>
                <Plot
                  data={accPlotData}
                  layout={{
                    ...plotLayoutBase,
                    title: {
                      text: "Accélérations",
                      font: { color: "#e8edf8", size: 16 },
                    },
                    shapes: shapesWithMarker,
                    annotations: phaseLayoutAnnotations,
                  }}
                  config={{ displaylogo: false, responsive: true }}
                  onClick={onPlotClick}
                  style={{ width: "100%", height: "320px" }}
                  useResizeHandler
                  plotly={Plotly}
                />
              </section>

              <section className="plot-card">
                <div className="plot-header">
                  <h3>Gyroscope (mdps)</h3>
                  <div
                    style={{ display: "flex", gap: "12px", fontSize: "12px" }}
                  >
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleGyroTraces.gx}
                        onChange={(e) =>
                          setVisibleGyroTraces((prev) => ({
                            ...prev,
                            gx: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#fc5b3f" }}>gx</span>
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleGyroTraces.gy}
                        onChange={(e) =>
                          setVisibleGyroTraces((prev) => ({
                            ...prev,
                            gy: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#8c7bff" }}>gy</span>
                    </label>
                    <label
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "4px",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={visibleGyroTraces.gz}
                        onChange={(e) =>
                          setVisibleGyroTraces((prev) => ({
                            ...prev,
                            gz: e.target.checked,
                          }))
                        }
                      />
                      <span style={{ color: "#2bbf6a" }}>gz</span>
                    </label>
                  </div>
                </div>
                <Plot
                  data={gyroPlotData}
                  layout={{
                    ...plotLayoutBase,
                    title: {
                      text: "Gyroscopes",
                      font: { color: "#e8edf8", size: 16 },
                    },
                    shapes: shapesWithMarker,
                    annotations: phaseLayoutAnnotations,
                  }}
                  config={{ displaylogo: false, responsive: true }}
                  onClick={onPlotClick}
                  style={{ width: "100%", height: "320px" }}
                  useResizeHandler
                  plotly={Plotly}
                />
              </section>
            </>
          ) : (
            <section
              className="plot-card"
              style={{ textAlign: "center", padding: "60px 20px" }}
            >
              <h3 style={{ color: "#8b95a7", marginBottom: "12px" }}>
                Aucun fichier CSV chargé
              </h3>
              <p style={{ color: "#6b7280" }}>
                Clique sur "Charger CSV 1" pour commencer l'analyse
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
