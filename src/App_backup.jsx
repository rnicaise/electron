import { useState } from "react";
import PhaseIdentification from "./PhaseIdentification";
import SampleComparison from "./SampleComparison";
import freejumpLogo from "./assets/logo.svg";
import "./App.css";

function App() {
  const [activeTab, setActiveTab] = useState("phases");

  return (
    <div style={{ 
      display: "flex", 
      flexDirection: "column", 
      height: "100vh",
      background: "#0c111a",
    }}>
      <div style={{
        padding: "16px 20px",
        background: "#0f1419",
        borderBottom: "1px solid #2a3042",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: "16px", marginBottom: "16px" }}>
          <img
            src={freejumpLogo}
            alt="FreeJump Logo"
            style={{ height: "32px" }}
          />
          <h1 style={{ fontSize: "20px", fontWeight: 600, color: "#e8edf8", margin: 0 }}>
            FreeJump Analyzer
          </h1>
        </div>
        
        {/* Barre d'onglets */}
        <div style={{
          display: "flex",
          gap: "8px",
        }}>
          <button
            onClick={() => setActiveTab("phases")}
            style={{
              padding: "8px 20px",
              background: activeTab === "phases" ? "#2563eb" : "#1a1f2e",
              color: "#e8edf8",
              border: "1px solid",
              borderColor: activeTab === "phases" ? "#3b82f6" : "#2a3042",
              borderRadius: "6px",
              cursor: "pointer",
              fontSize: "14px",
              fontWeight: activeTab === "phases" ? 600 : 400,
              transition: "all 0.2s",
            }}
          >
            Identification des phases
          </button>
          <button
            onClick={() => setActiveTab("comparison")}
            style={{
              padding: "8px 20px",
              background: activeTab === "comparison" ? "#2563eb" : "#1a1f2e",
              color: "#e8edf8",
              border: "1px solid",
              borderColor: activeTab === "comparison" ? "#3b82f6" : "#2a3042",
              borderRadius: "6px",
              cursor: "pointer",
              fontSize: "14px",
              fontWeight: activeTab === "comparison" ? 600 : 400,
              transition: "all 0.2s",
            }}
          >
            Comparaison de samples
          </button>
        </div>
      </div>

      {/* Contenu des onglets */}
      <div style={{
        flex: 1,
        minHeight: 0,
        overflow: "hidden",
        padding: "12px",
      }}>
        {activeTab === "phases" && <PhaseIdentification />}
        {activeTab === "comparison" && <SampleComparison />}
      </div>
    </div>
  );
}

export default App;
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

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const sliceSeriesWindow = (series, startTime, durationSeconds, filterOptions = null) => {
  if (!series || !Array.isArray(series.times) || series.times.length === 0) {
    return null;
  }
  const windowEnd = startTime + durationSeconds;
  const indices = [];
  series.times.forEach((time, index) => {
    if (time >= startTime && time <= windowEnd) {
      indices.push(index);
    }
  });

  if (!indices.length) return null;

  const sliceArray = (inputArray) => {
    if (!Array.isArray(inputArray)) return [];
    return indices
      .map((idx) => inputArray[idx])
      .filter((value) => Number.isFinite(value));
  };

  let gyroMagnitudeSource = series.magnitudeGyro;
  if (!gyroMagnitudeSource && Array.isArray(series.gyroX)) {
    gyroMagnitudeSource = series.gyroX.map((gx, idx) => {
      const gy = Array.isArray(series.gyroY) ? series.gyroY[idx] || 0 : 0;
      const gz = Array.isArray(series.gyroZ) ? series.gyroZ[idx] || 0 : 0;
      return Math.sqrt((gx || 0) ** 2 + gy ** 2 + gz ** 2);
    });
  }

  let accMagnitudeSource = series.magnitude;
  if (!accMagnitudeSource && Array.isArray(series.accX)) {
    accMagnitudeSource = series.accX.map((ax, idx) => {
      const ay = Array.isArray(series.accY) ? series.accY[idx] || 0 : 0;
      const az = Array.isArray(series.accZ) ? series.accZ[idx] || 0 : 0;
      return Math.sqrt((ax || 0) ** 2 + ay ** 2 + az ** 2);
    });
  }

  let gyroMagnitude = sliceArray(gyroMagnitudeSource);
  let accMagnitude = sliceArray(accMagnitudeSource);

  // Appliquer le filtre passe-bande si demandé
  if (filterOptions?.enabled && series.sampleRate) {
    gyroMagnitude = applyBandpassFilter(
      gyroMagnitude,
      series.sampleRate,
      filterOptions.freqMin,
      filterOptions.freqMax
    );
    accMagnitude = applyBandpassFilter(
      accMagnitude,
      series.sampleRate,
      filterOptions.freqMin,
      filterOptions.freqMax
    );
  }

  return {
    times: indices.map((idx) => series.times[idx]),
    gyroMagnitude,
    accMagnitude,
  };
};

const rms = (values) => {
  if (!values || !values.length) return 0;
  const sumSquares = values.reduce((sum, value) => sum + value * value, 0);
  return Math.sqrt(sumSquares / values.length);
};

const autocorrelationMax = (values) => {
  if (!values || values.length < 2) return 0;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const centered = values.map((value) => value - mean);
  const variance = centered.reduce((sum, value) => sum + value * value, 0);
  if (variance === 0) return 0;
  let best = -Infinity;
  for (let lag = 1; lag < centered.length; lag++) {
    let numerator = 0;
    for (let i = 0; i < centered.length - lag; i++) {
      numerator += centered[i] * centered[i + lag];
    }
    const corr = numerator / variance;
    if (corr > best) best = corr;
  }
  return Number.isFinite(best) ? best : 0;
};

const dominantFrequency = (values, sampleRate) => {
  if (!values || values.length < 4 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return 0;
  }
  const N = values.length;
  const real = new Array(N).fill(0);
  const imag = new Array(N).fill(0);
  for (let k = 0; k < N; k++) {
    for (let n = 0; n < N; n++) {
      const angle = (2 * Math.PI * k * n) / N;
      real[k] += values[n] * Math.cos(angle);
      imag[k] -= values[n] * Math.sin(angle);
    }
  }
  const magnitudes = real.map((re, idx) => Math.sqrt(re * re + imag[idx] * imag[idx]));
  let bestIdx = 1;
  for (let i = 1; i < Math.floor(magnitudes.length / 2); i++) {
    if (magnitudes[i] > magnitudes[bestIdx]) {
      bestIdx = i;
    }
  }
  return (bestIdx * sampleRate) / N;
};

const correlationCoefficient = (valuesA, valuesB) => {
  if (
    !valuesA ||
    !valuesB ||
    valuesA.length !== valuesB.length ||
    valuesA.length === 0
  ) {
    return 0;
  }
  const len = valuesA.length;
  const meanA = valuesA.reduce((sum, val) => sum + val, 0) / len;
  const meanB = valuesB.reduce((sum, val) => sum + val, 0) / len;
  let numerator = 0;
  let denomA = 0;
  let denomB = 0;
  for (let i = 0; i < len; i++) {
    const da = valuesA[i] - meanA;
    const db = valuesB[i] - meanB;
    numerator += da * db;
    denomA += da * da;
    denomB += db * db;
  }
  const denominator = Math.sqrt(denomA * denomB);
  if (!Number.isFinite(denominator) || denominator === 0) return 0;
  return numerator / denominator;
};

const energy = (values) => {
  if (!values || !values.length) return 0;
  return values.reduce((sum, val) => sum + val * val, 0);
};

// Calcul de la distance DTW (Dynamic Time Warping) avec contrainte de fenêtre
const computeDTW = (seriesA, seriesB, windowSize = 50) => {
  if (
    !Array.isArray(seriesA) ||
    !Array.isArray(seriesB) ||
    seriesA.length === 0 ||
    seriesB.length === 0
  ) {
    return null;
  }

  const n = seriesA.length;
  const m = seriesB.length;

  // Limiter la taille pour éviter des calculs trop lourds
  const maxSize = 500;
  let a = seriesA;
  let b = seriesB;

  // Sous-échantillonner si nécessaire
  if (n > maxSize || m > maxSize) {
    const stepA = Math.ceil(n / maxSize);
    const stepB = Math.ceil(m / maxSize);
    a = seriesA.filter((_, i) => i % stepA === 0);
    b = seriesB.filter((_, i) => i % stepB === 0);
  }

  const nn = a.length;
  const mm = b.length;

  // Matrice DTW avec contrainte de fenêtre (Sakoe-Chiba band)
  const dtw = Array(nn + 1)
    .fill(null)
    .map(() => Array(mm + 1).fill(Infinity));
  dtw[0][0] = 0;

  const w = Math.min(windowSize, Math.max(nn, mm));

  for (let i = 1; i <= nn; i++) {
    const jStart = Math.max(1, i - w);
    const jEnd = Math.min(mm, i + w);

    for (let j = jStart; j <= jEnd; j++) {
      const cost = Math.abs(a[i - 1] - b[j - 1]);
      dtw[i][j] = cost + Math.min(dtw[i - 1][j], dtw[i][j - 1], dtw[i - 1][j - 1]);
    }
  }

  const distance = dtw[nn][mm];
  if (!Number.isFinite(distance)) return null;

  // Normaliser par la longueur du chemin (approximation: moyenne des longueurs)
  const pathLength = (nn + mm) / 2;
  
  // Backtracking pour récupérer le chemin optimal
  const path = [];
  let i = nn;
  let j = mm;
  
  while (i > 0 && j > 0) {
    path.push({ i: i - 1, j: j - 1, valueA: a[i - 1], valueB: b[j - 1] });
    
    const diagCost = dtw[i - 1][j - 1];
    const leftCost = dtw[i][j - 1];
    const upCost = dtw[i - 1][j];
    
    if (diagCost <= leftCost && diagCost <= upCost) {
      i -= 1;
      j -= 1;
    } else if (leftCost <= upCost) {
      j -= 1;
    } else {
      i -= 1;
    }
  }
  
  path.reverse();
  
  return {
    distance: distance / pathLength,
    path,
  };
};

// Filtre passe-bande Butterworth 2ème ordre simplifié
const applyBandpassFilter = (signal, sampleRate, freqMin, freqMax) => {
  if (!signal || !signal.length || !sampleRate || sampleRate <= 0) {
    return signal;
  }

  // Vérifier que les fréquences sont valides
  if (freqMin <= 0 || freqMax <= freqMin || freqMax >= sampleRate / 2) {
    return signal;
  }

  // Filtre passe-haut puis passe-bas (approximation simple)
  // Pour un vrai filtre Butterworth, il faudrait une bibliothèque de DSP
  // Ici on utilise une moyenne glissante inversée pour simplifier
  
  const windowSizeHigh = Math.max(1, Math.round(sampleRate / freqMin));
  const windowSizeLow = Math.max(1, Math.round(sampleRate / freqMax));

  // Passe-haut: signal - moyenne glissante (retire les basses fréquences)
  const highPass = signal.map((val, i) => {
    const start = Math.max(0, i - Math.floor(windowSizeHigh / 2));
    const end = Math.min(signal.length, i + Math.ceil(windowSizeHigh / 2));
    const window = signal.slice(start, end);
    const mean = window.reduce((sum, v) => sum + v, 0) / window.length;
    return val - mean;
  });

  // Passe-bas: moyenne glissante (lisse le signal)
  const filtered = highPass.map((val, i) => {
    const start = Math.max(0, i - Math.floor(windowSizeLow / 2));
    const end = Math.min(highPass.length, i + Math.ceil(windowSizeLow / 2));
    const window = highPass.slice(start, end);
    return window.reduce((sum, v) => sum + v, 0) / window.length;
  });

  return filtered;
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
    // Préserver les infos d'extraction
    extracted: entry.extracted === true,
    extractedAt: entry.extractedAt || null,
    extractedCsvPath: entry.extractedCsvPath || null,
    extractedVideoPath: entry.extractedVideoPath || null,
  };
};

const normalizePhases = (rawEntries) => {
  if (!Array.isArray(rawEntries)) return [];
  return rawEntries
    .map(normalizePhaseEntry)
    .filter(Boolean)
    .sort((a, b) => b.start - a.start);
};

const DEFAULT_METRIC_WINDOW = 2;

const FEATURE_METRIC_DEFS = [
  { key: "gyroRms", label: "RMS(|ω|)", decimals: 2 },
  { key: "gyroDominant", label: "Fréquence dominante |ω|", decimals: 2, suffix: "Hz" },
  { key: "gyroAutocorr", label: "Autocorr max", decimals: 2 },
  { key: "accRms", label: "RMS(|a|)", decimals: 2 },
  { key: "gyroAccCorr", label: "Corr(|ω|, |a|)", decimals: 2 },
  { key: "energyRatio", label: "Énergie gyro / acc", decimals: 2 },
];

const COUPLING_METRIC_DEFS = [
  { key: "lagZeroCorr", label: "Corr(|ω|1, |ω|2)", decimals: 2 },
  { key: "crossCorrMax", label: "CrossCorr max +/-0.5s", decimals: 2 },
  { key: "lagAtMaxMs", label: "Lag @ max", decimals: 0, suffix: "ms" },
  { key: "dtwDistance", label: "Distance DTW", decimals: 2 },
  { key: "gyroRmsRatio", label: "Ratio RMS gyro", decimals: 2 },
  { key: "accRmsRatio", label: "Ratio RMS acc", decimals: 2 },
];

const computeWindowMetrics = (windowSlice, sampleRate = 0) => {
  if (!windowSlice) {
    return null;
  }

  const gyroMag = windowSlice.gyroMagnitude;
  const accMag = windowSlice.accMagnitude;
  if (!gyroMag?.length || !accMag?.length) {
    return null;
  }

  const gyroRms = rms(gyroMag);
  const accRms = rms(accMag);
  const gyroDominant = dominantFrequency(gyroMag, sampleRate || 0);
  const gyroAutocorr = autocorrelationMax(gyroMag);
  const gyroAccCorr = correlationCoefficient(gyroMag, accMag);
  const gyroEnergy = energy(gyroMag);
  const accEnergy = energy(accMag);
  const energyRatio = accEnergy > 0 ? gyroEnergy / accEnergy : null;

  return {
    gyroRms,
    accRms,
    gyroDominant,
    gyroAutocorr,
    gyroAccCorr,
    energyRatio,
  };
};

const interpolateValue = (targetTime, times, values) => {
  if (
    !Array.isArray(times) ||
    !Array.isArray(values) ||
    times.length !== values.length ||
    times.length === 0
  ) {
    return null;
  }

  if (targetTime < times[0] || targetTime > times[times.length - 1]) {
    return null;
  }

  let left = 0;
  let right = times.length - 1;
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (times[mid] === targetTime) {
      return values[mid];
    }
    if (times[mid] < targetTime) {
      left = mid;
    } else {
      right = mid;
    }
  }

  const span = times[right] - times[left];
  if (span === 0) {
    return values[left];
  }
  const ratio = (targetTime - times[left]) / span;
  const v0 = values[left];
  const v1 = values[right];
  return v0 + ratio * (v1 - v0);
};

const alignWindowSamples = (
  referenceTimes,
  referenceValues,
  targetTimes,
  targetValues,
  fallbackDtSeconds = null,
) => {
  if (
    !Array.isArray(referenceTimes) ||
    !Array.isArray(referenceValues) ||
    !Array.isArray(targetTimes) ||
    !Array.isArray(targetValues) ||
    referenceTimes.length === 0 ||
    targetTimes.length === 0
  ) {
    return null;
  }

  const alignedRef = [];
  const alignedTarget = [];
  const usedTimes = [];
  const step = Math.max(1, Math.floor(referenceTimes.length / 1500));

  for (let i = 0; i < referenceTimes.length; i += step) {
    const t = referenceTimes[i];
    const refVal = referenceValues[i];
    const interpolated = interpolateValue(t, targetTimes, targetValues);
    if (!Number.isFinite(refVal) || !Number.isFinite(interpolated)) {
      continue;
    }
    alignedRef.push(refVal);
    alignedTarget.push(interpolated);
    usedTimes.push(t);
  }

  if (alignedRef.length < 5) {
    return null;
  }

  let dtSeconds = 0;
  if (usedTimes.length > 1) {
    const total = usedTimes[usedTimes.length - 1] - usedTimes[0];
    dtSeconds = total > 0 ? total / (usedTimes.length - 1) : 0;
  }

  if ((!Number.isFinite(dtSeconds) || dtSeconds <= 0) && Number.isFinite(fallbackDtSeconds)) {
    dtSeconds = fallbackDtSeconds;
  }

  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
    return null;
  }

  return {
    reference: alignedRef,
    target: alignedTarget,
    dtSeconds,
  };
};

const computeBestCrossCorrelation = (seriesA, seriesB, dtSeconds, maxLagSeconds) => {
  if (
    !Array.isArray(seriesA) ||
    !Array.isArray(seriesB) ||
    seriesA.length !== seriesB.length ||
    seriesA.length < 5
  ) {
    return null;
  }
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0 || !Number.isFinite(maxLagSeconds)) {
    return null;
  }

  const maxLagSamples = Math.max(1, Math.round(maxLagSeconds / dtSeconds));
  let bestCorr = null;
  let bestLag = 0;

  for (let lag = -maxLagSamples; lag <= maxLagSamples; lag++) {
    const overlap = seriesA.length - Math.abs(lag);
    if (overlap < 5) continue;
    let startA = 0;
    let startB = 0;
    if (lag > 0) {
      startA = lag;
    } else if (lag < 0) {
      startB = -lag;
    }
    const segmentA = seriesA.slice(startA, startA + overlap);
    const segmentB = seriesB.slice(startB, startB + overlap);
    const corr = correlationCoefficient(segmentA, segmentB);
    if (!Number.isFinite(corr)) continue;
    if (bestCorr === null || Math.abs(corr) > Math.abs(bestCorr)) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestCorr === null) {
    return null;
  }

  return {
    corr: bestCorr,
    lagSamples: bestLag,
    lagSeconds: bestLag * dtSeconds,
  };
};

function App() {
  const videoRef = useRef(null);
  const [csvPath, setCsvPath] = useState("");
  const [csvPath2, setCsvPath2] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [videoFilePath, setVideoFilePath] = useState(""); // Chemin réel du fichier vidéo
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
  const [metricWindow, setMetricWindow] = useState(DEFAULT_METRIC_WINDOW);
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
    magnitude: true,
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
    magnitude: true,
  });
  const [mediaPanelTab, setMediaPanelTab] = useState("sync");

  // États pour le filtre passe-bande
  const [bandpassEnabled, setBandpassEnabled] = useState(false);
  const [bandpassFreqMin, setBandpassFreqMin] = useState(0.5);
  const [bandpassFreqMax, setBandpassFreqMax] = useState(20);

  // Liste des fichiers déjà extraits
  const [extractedFiles, setExtractedFiles] = useState([]);

  // Charger la liste des fichiers extraits quand csvPath change
  useEffect(() => {
    const loadExtractedFiles = async () => {
      if (!csvPath || !window.electronAPI?.listExtractedFiles) {
        setExtractedFiles([]);
        return;
      }
      try {
        const files = await window.electronAPI.listExtractedFiles(csvPath);
        setExtractedFiles(files);
      } catch (error) {
        console.error("Erreur chargement fichiers extraits:", error);
        setExtractedFiles([]);
      }
    };
    loadExtractedFiles();
  }, [csvPath]);

  const timesDate = useMemo(() => {
    if (!series) return [];
    return series.times.map((t) => new Date(t * 1000));
  }, [series]);

  const filteredMagnitude1 = useMemo(() => {
    if (!series) return [];
    if (!bandpassEnabled) return series.magnitude;
    return applyBandpassFilter(series.magnitude, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax);
  }, [series, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  const timesDate2 = useMemo(() => {
    if (!series2) return [];
    return series2.times.map((t) => new Date((t + csv2Offset) * 1000));
  }, [series2, csv2Offset]);

  const filteredMagnitude2 = useMemo(() => {
    if (!series2) return [];
    if (!bandpassEnabled) return series2.magnitude;
    return applyBandpassFilter(series2.magnitude, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax);
  }, [series2, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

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

  // Vérifier si l'extraction est possible (CSV selle + CSV cavalier + vidéo)
  const canExtract = !!(series && series2 && csvPath && csvPath2 && videoFilePath);

  const extractPhase = async (phase) => {
    if (!canExtract) {
      alert("Pour extraire une phase, vous devez charger :\n• CSV selle\n• CSV cavalier\n• Vidéo");
      return;
    }

    try {
      // Extraire les données du CSV selle
      const startIdxSaddle = series.times.findIndex(t => t >= phase.start);
      const endIdxSaddle = series.times.findIndex(t => t >= phase.end);
      
      if (startIdxSaddle === -1 || endIdxSaddle === -1) {
        alert("Impossible de trouver les données selle pour cette phase.");
        return;
      }

      const headersSaddle = ["time", "accX", "accY", "accZ"];
      if (series.gyroX) headersSaddle.push("gyroX", "gyroY", "gyroZ");

      const rowsSaddle = [headersSaddle.join(",")];
      for (let i = startIdxSaddle; i <= endIdxSaddle; i++) {
        const row = [
          series.times[i],
          series.accX?.[i] ?? "",
          series.accY?.[i] ?? "",
          series.accZ?.[i] ?? "",
        ];
        if (series.gyroX) {
          row.push(
            series.gyroX?.[i] ?? "",
            series.gyroY?.[i] ?? "",
            series.gyroZ?.[i] ?? ""
          );
        }
        rowsSaddle.push(row.join(","));
      }
      const csvDataSaddle = rowsSaddle.join("\n");

      // Extraire les données du CSV cavalier (avec offset)
      const phase2Start = phase.start - csv2Offset;
      const phase2End = phase.end - csv2Offset;
      const startIdxRider = series2.times.findIndex(t => t >= phase2Start);
      const endIdxRider = series2.times.findIndex(t => t >= phase2End);
      
      if (startIdxRider === -1 || endIdxRider === -1) {
        alert("Impossible de trouver les données cavalier pour cette phase.");
        return;
      }

      const headersRider = ["time", "accX", "accY", "accZ"];
      if (series2.gyroX) headersRider.push("gyroX", "gyroY", "gyroZ");

      const rowsRider = [headersRider.join(",")];
      for (let i = startIdxRider; i <= endIdxRider; i++) {
        const row = [
          series2.times[i],
          series2.accX?.[i] ?? "",
          series2.accY?.[i] ?? "",
          series2.accZ?.[i] ?? "",
        ];
        if (series2.gyroX) {
          row.push(
            series2.gyroX?.[i] ?? "",
            series2.gyroY?.[i] ?? "",
            series2.gyroZ?.[i] ?? ""
          );
        }
        rowsRider.push(row.join(","));
      }
      const csvDataRider = rowsRider.join("\n");

      // Appeler l'API Electron pour extraire
      // Les temps de la phase sont en temps CSV, on doit les convertir en temps vidéo
      const videoStartTime = Math.max(0, phase.start - videoOffset);
      const videoEndTime = Math.max(0, phase.end - videoOffset);
      
      const result = await window.electronAPI.extractPhase({
        csvPath,
        csvPath2,
        videoPath: videoFilePath,
        phase: {
          start: phase.start, // Garder les temps CSV pour l'identification
          end: phase.end,
          videoStart: videoStartTime,
          videoEnd: videoEndTime,
          phaseType: phase.phaseType,
        },
        csvDataSaddle,
        csvDataRider,
      });

      if (result.success) {
        // Marquer la phase comme extraite
        setAnnotations((prev) =>
          prev.map((p) =>
            p.id === phase.id
              ? { 
                  ...p, 
                  extracted: true, 
                  extractedAt: new Date().toISOString(),
                  extractedCsvSaddlePath: result.csvSaddlePath,
                  extractedCsvRiderPath: result.csvRiderPath,
                  extractedVideoPath: result.videoPath || null,
                }
              : p
          )
        );

        // Rafraîchir la liste des fichiers extraits
        if (window.electronAPI?.listExtractedFiles) {
          const files = await window.electronAPI.listExtractedFiles(csvPath);
          setExtractedFiles(files);
        }

        let message = `Phase extraite avec succès !\n\nCSV selle: ${result.csvSaddlePath}\nCSV cavalier: ${result.csvRiderPath}`;
        
        if (result.videoPath) {
          message += `\nVidéo: ${result.videoPath}`;
        } else if (result.videoError) {
          message += `\n\n⚠️ La vidéo n'a pas pu être extraite: ${result.videoError}`;
          message += `\n\nPour extraire la vidéo, installez ffmpeg:\nbrew install ffmpeg`;
        }
        
        alert(message);
      } else {
        alert(`Erreur lors de l'extraction: ${result.error}`);
      }
    } catch (error) {
      console.error("Erreur extraction:", error);
      alert(`Erreur: ${error.message}`);
    }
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
      setError("Impossible de parser le CSV cavalier. Vérifie le format.");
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
    setVideoFilePath(filePath); // Stocker le chemin réel
    setCurrentTime(0);
    if (videoRef.current) {
      videoRef.current.load();
    }
  };

  const accPlotData = useMemo(() => {
    if (!series) return [];
    const traces = [];

    // Appliquer le filtre si activé
    const accXData = bandpassEnabled ? applyBandpassFilter(series.accX, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.accX;
    const accYData = bandpassEnabled ? applyBandpassFilter(series.accY, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.accY;
    const accZData = bandpassEnabled ? applyBandpassFilter(series.accZ, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.accZ;
    const magnitudeData = bandpassEnabled ? applyBandpassFilter(series.magnitude, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.magnitude;

    if (visibleAccTraces.ax) {
      traces.push({
        x: timesDate,
        y: accXData,
        name: "ax",
        mode: "lines",
        line: { color: "#2f8cff", width: 1 },
      });
    }

    if (visibleAccTraces.ay) {
      traces.push({
        x: timesDate,
        y: accYData,
        name: "ay",
        mode: "lines",
        line: { color: "#00c2b2", width: 1 },
      });
    }

    if (visibleAccTraces.az) {
      traces.push({
        x: timesDate,
        y: accZData,
        name: "az",
        mode: "lines",
        line: { color: "#f5b73b", width: 1 },
      });
    }

    if (visibleAccTraces.magnitude) {
      traces.push({
        x: timesDate,
        y: magnitudeData,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series, timesDate, visibleAccTraces, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  // Données pour le graphique acc du CSV 2
  const accPlotData2 = useMemo(() => {
    if (!series2) return [];
    const traces = [];

    // Appliquer le filtre si activé
    const accXData = bandpassEnabled ? applyBandpassFilter(series2.accX, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.accX;
    const accYData = bandpassEnabled ? applyBandpassFilter(series2.accY, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.accY;
    const accZData = bandpassEnabled ? applyBandpassFilter(series2.accZ, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.accZ;

    if (visibleAccTraces2.ax) {
      traces.push({
        x: timesDate2,
        y: accXData,
        name: "ax",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleAccTraces2.ay) {
      traces.push({
        x: timesDate2,
        y: accYData,
        name: "ay",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleAccTraces2.az) {
      traces.push({
        x: timesDate2,
        y: accZData,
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
      const magnitudeData = bandpassEnabled ? applyBandpassFilter(magnitude, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : magnitude;
      traces.push({
        x: timesDate2,
        y: magnitudeData,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series2, timesDate2, visibleAccTraces2, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  const gyroPlotData = useMemo(() => {
    if (!series) return [];
    const traces = [];

    // Appliquer le filtre si activé
    const gyroXData = bandpassEnabled ? applyBandpassFilter(series.gyroX, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.gyroX;
    const gyroYData = bandpassEnabled ? applyBandpassFilter(series.gyroY, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.gyroY;
    const gyroZData = bandpassEnabled ? applyBandpassFilter(series.gyroZ, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series.gyroZ;

    if (visibleGyroTraces.gx) {
      traces.push({
        x: timesDate,
        y: gyroXData,
        name: "gx",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleGyroTraces.gy) {
      traces.push({
        x: timesDate,
        y: gyroYData,
        name: "gy",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleGyroTraces.gz) {
      traces.push({
        x: timesDate,
        y: gyroZData,
        name: "gz",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }

    if (visibleGyroTraces.magnitude) {
      const magnitude = series.gyroX.map((gx, i) => {
        const gy = series.gyroY[i];
        const gz = series.gyroZ[i];
        return Math.sqrt(gx * gx + gy * gy + gz * gz);
      });
      const magnitudeData = bandpassEnabled ? applyBandpassFilter(magnitude, series.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : magnitude;
      traces.push({
        x: timesDate,
        y: magnitudeData,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series, timesDate, visibleGyroTraces, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  // Données pour le graphique gyro du CSV 2
  const gyroPlotData2 = useMemo(() => {
    if (!series2) return [];
    const traces = [];

    // Appliquer le filtre si activé
    const gyroXData = bandpassEnabled ? applyBandpassFilter(series2.gyroX, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.gyroX;
    const gyroYData = bandpassEnabled ? applyBandpassFilter(series2.gyroY, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.gyroY;
    const gyroZData = bandpassEnabled ? applyBandpassFilter(series2.gyroZ, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : series2.gyroZ;

    if (visibleGyroTraces2.gx) {
      traces.push({
        x: timesDate2,
        y: gyroXData,
        name: "gx",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }

    if (visibleGyroTraces2.gy) {
      traces.push({
        x: timesDate2,
        y: gyroYData,
        name: "gy",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }

    if (visibleGyroTraces2.gz) {
      traces.push({
        x: timesDate2,
        y: gyroZData,
        name: "gz",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }

    if (visibleGyroTraces2.magnitude) {
      const magnitude = series2.gyroX.map((gx, i) => {
        const gy = series2.gyroY[i];
        const gz = series2.gyroZ[i];
        return Math.sqrt(gx * gx + gy * gy + gz * gz);
      });
      const magnitudeData = bandpassEnabled ? applyBandpassFilter(magnitude, series2.sampleRate || 100, bandpassFreqMin, bandpassFreqMax) : magnitude;
      traces.push({
        x: timesDate2,
        y: magnitudeData,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }

    return traces;
  }, [series2, timesDate2, visibleGyroTraces2, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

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
      const m1 = filteredMagnitude1[i];
      // Appliquer l'offset CSV2 lors de l'interpolation
      const m2 = interpolate(t1 - csv2Offset, series2.times, filteredMagnitude2);

      mag1.push(m1);
      mag2Aligned.push(m2);
      timesAligned.push(t1);
    }

    return { mag1, mag2Aligned, timesAligned };
  }, [series, series2, csv2Offset, filteredMagnitude1, filteredMagnitude2]);

  // Données de différence (optimisé)
  const differenceData = useMemo(() => {
    if (!alignedData || !series) return [];

    return alignedData.timesAligned.map(
      (t, i) => alignedData.mag1[i] - alignedData.mag2Aligned[i],
    );
  }, [alignedData, series]);

  // Calcul du DTW glissant sur toute la durée
  const dtwOverTime = useMemo(() => {
    if (!series || !series2 || !filteredMagnitude1 || !filteredMagnitude2) return null;

    const windowDuration = 2; // Fenêtre de 2 secondes
    const stepSize = 0.5; // Calcul tous les 0.5s
    const maxTime = Math.min(
      series.times[series.times.length - 1],
      series2.times[series2.times.length - 1] + csv2Offset
    );

    const times = [];
    const distances = [];
    const correlations = [];

    for (let t = windowDuration / 2; t < maxTime - windowDuration / 2; t += stepSize) {
      const filterOptions = bandpassEnabled ? { enabled: true, freqMin: bandpassFreqMin, freqMax: bandpassFreqMax } : null;
      
      const slice1 = sliceSeriesWindow(series, t - windowDuration / 2, windowDuration, filterOptions);
      const slice2 = sliceSeriesWindow(series2, t - windowDuration / 2 - csv2Offset, windowDuration, filterOptions);

      if (!slice1?.gyroMagnitude?.length || !slice2?.gyroMagnitude?.length) continue;

      // Aligner les deux fenêtres
      const alignedTimesSecondary = slice2.times.map((time) => time + csv2Offset);
      const fallbackDtSeconds = series?.sampleRate && series.sampleRate > 0 ? 1 / series.sampleRate : null;

      const aligned = alignWindowSamples(
        slice1.times,
        slice1.gyroMagnitude,
        alignedTimesSecondary,
        slice2.gyroMagnitude,
        fallbackDtSeconds,
      );

      if (!aligned) continue;

      const dtwResult = computeDTW(aligned.reference, aligned.target, 50);
      const corr = correlationCoefficient(aligned.reference, aligned.target);

      times.push(t);
      distances.push(dtwResult?.distance ?? null);
      correlations.push(Number.isFinite(corr) ? corr : null);
    }

    return { times, distances, correlations };
  }, [series, series2, csv2Offset, filteredMagnitude1, filteredMagnitude2, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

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

  const safeMetricWindow = useMemo(() => clamp(metricWindow, 0.25, 10), [metricWindow]);

  const currentWindowSlicePrimary = useMemo(() => {
    if (!series) return null;
    const windowStart = Math.max(0, currentTime - safeMetricWindow / 2);
    const filterOptions = bandpassEnabled ? { enabled: true, freqMin: bandpassFreqMin, freqMax: bandpassFreqMax } : null;
    return sliceSeriesWindow(series, windowStart, safeMetricWindow, filterOptions);
  }, [series, currentTime, safeMetricWindow, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  const currentWindowSliceSecondary = useMemo(() => {
    if (!series2) return null;
    const windowStart = currentTime - safeMetricWindow / 2 - csv2Offset;
    const filterOptions = bandpassEnabled ? { enabled: true, freqMin: bandpassFreqMin, freqMax: bandpassFreqMax } : null;
    return sliceSeriesWindow(series2, windowStart, safeMetricWindow, filterOptions);
  }, [series2, currentTime, safeMetricWindow, csv2Offset, bandpassEnabled, bandpassFreqMin, bandpassFreqMax]);

  const windowMetricsPrimary = useMemo(() => {
    return computeWindowMetrics(currentWindowSlicePrimary, series?.sampleRate || 0);
  }, [currentWindowSlicePrimary, series]);

  const windowMetricsSecondary = useMemo(() => {
    return computeWindowMetrics(currentWindowSliceSecondary, series2?.sampleRate || 0);
  }, [currentWindowSliceSecondary, series2]);

  const crossMetrics = useMemo(() => {
    if (!series2) {
      return null;
    }

    const gyroRmsRatio =
      Number.isFinite(windowMetricsPrimary?.gyroRms) &&
      Number.isFinite(windowMetricsSecondary?.gyroRms) &&
      windowMetricsPrimary.gyroRms !== 0
        ? windowMetricsSecondary.gyroRms / windowMetricsPrimary.gyroRms
        : null;

    const accRmsRatio =
      Number.isFinite(windowMetricsPrimary?.accRms) &&
      Number.isFinite(windowMetricsSecondary?.accRms) &&
      windowMetricsPrimary.accRms !== 0
        ? windowMetricsSecondary.accRms / windowMetricsPrimary.accRms
        : null;

    const baseResult = {
      lagZeroCorr: null,
      crossCorrMax: null,
      lagAtMaxMs: null,
      gyroRmsRatio,
      accRmsRatio,
    };

    if (
      !currentWindowSlicePrimary ||
      !currentWindowSliceSecondary ||
      !currentWindowSlicePrimary.gyroMagnitude?.length ||
      !currentWindowSliceSecondary.gyroMagnitude?.length
    ) {
      return baseResult;
    }

    const alignedTimesSecondary = currentWindowSliceSecondary.times.map((time) => time + csv2Offset);
    const fallbackDtSeconds =
      series?.sampleRate && series.sampleRate > 0 ? 1 / series.sampleRate : null;

    const aligned = alignWindowSamples(
      currentWindowSlicePrimary.times,
      currentWindowSlicePrimary.gyroMagnitude,
      alignedTimesSecondary,
      currentWindowSliceSecondary.gyroMagnitude,
      fallbackDtSeconds,
    );

    if (!aligned) {
      return baseResult;
    }

    const lagZeroCorr = correlationCoefficient(aligned.reference, aligned.target);
    const crossCorr = computeBestCrossCorrelation(
      aligned.reference,
      aligned.target,
      aligned.dtSeconds,
      0.5,
    );

    // Calcul de la distance DTW
    const dtwResult = computeDTW(aligned.reference, aligned.target, 50);

    return {
      ...baseResult,
      lagZeroCorr: Number.isFinite(lagZeroCorr) ? lagZeroCorr : null,
      crossCorrMax: crossCorr?.corr ?? null,
      lagAtMaxMs:
        crossCorr?.lagSeconds !== undefined && crossCorr?.lagSeconds !== null
          ? crossCorr.lagSeconds * 1000
          : null,
      dtwDistance: dtwResult?.distance ?? null,
      dtwPath: dtwResult?.path ?? null,
    };
  }, [
    series,
    series2,
    csv2Offset,
    currentWindowSlicePrimary,
    currentWindowSliceSecondary,
    windowMetricsPrimary,
    windowMetricsSecondary,
  ]);

  const formatMetricValue = (metrics, definition) => {
    const decimals =
      Number.isFinite(definition.decimals) && definition.decimals >= 0
        ? definition.decimals
        : 2;
    const suffix = definition.suffix || "";
    const value = metrics?.[definition.key];
    if (!Number.isFinite(value)) {
      return "N/A";
    }
    const formatted = value.toFixed(decimals);
    return suffix ? `${formatted} ${suffix}` : formatted;
  };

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
                style={{ width: "100%", background: "#8699ba", borderColor: "#8699ba" }}
              >
                Charger CSV selle
              </button>
              <button
                className="primary"
                onClick={loadCsv2}
                style={{ width: "100%", background: "#8699ba", borderColor: "#8699ba" }}
              >
                Charger CSV cavalier
              </button>
              <button
                className="primary"
                onClick={loadVideo}
                style={{ width: "100%", background: "#bab386", borderColor: "#bab386" }}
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
              {csvPath && <div>🐴 Selle: {csvPath.split("/").pop()}</div>}
              {csvPath2 && <div>🧑 Cavalier: {csvPath2.split("/").pop()}</div>}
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
              <h2>Synchronisation Cavalier</h2>
              <p
                style={{
                  fontSize: "13px",
                  color: "#8b95a7",
                  marginBottom: "12px",
                }}
              >
                Ajuste le décalage temporel du CSV cavalier par rapport au CSV selle pour aligner les signaux.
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
            <h2>Filtrage</h2>
            <p
              style={{
                fontSize: "13px",
                color: "#8b95a7",
                marginBottom: "12px",
              }}
            >
              Filtre passe-bande pour isoler certaines fréquences.
            </p>
            <div style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "12px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={bandpassEnabled}
                  onChange={(e) => setBandpassEnabled(e.target.checked)}
                />
                <span style={{ fontSize: "13px", color: "#cdd6e5" }}>Activer le filtre</span>
              </label>
            </div>
            <div style={{ display: "grid", gap: "10px" }}>
              <div>
                <label className="form-label" style={{ marginBottom: "6px", display: "block" }}>
                  Fréquence min (Hz)
                </label>
                <input
                  type="number"
                  min="0.1"
                  max={bandpassFreqMax - 0.1}
                  step="0.5"
                  value={bandpassFreqMin}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!isNaN(val) && val > 0) {
                      setBandpassFreqMin(Math.min(val, bandpassFreqMax - 0.1));
                    }
                  }}
                  disabled={!bandpassEnabled}
                  style={{
                    width: "100%",
                    padding: "8px",
                    borderRadius: "0",
                    border: "1px solid rgba(255,255,255,0.1)",
                    background: "rgba(10,14,22,0.6)",
                    color: "var(--ink)",
                    fontSize: "14px",
                  }}
                />
              </div>
              <div>
                <label className="form-label" style={{ marginBottom: "6px", display: "block" }}>
                  Fréquence max (Hz)
                </label>
                <input
                  type="number"
                  min={bandpassFreqMin + 0.1}
                  max="100"
                  step="0.5"
                  value={bandpassFreqMax}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (!isNaN(val) && val > bandpassFreqMin) {
                      setBandpassFreqMax(val);
                    }
                  }}
                  disabled={!bandpassEnabled}
                  style={{
                    width: "100%",
                    padding: "8px",
                    borderRadius: "0",
                    border: "1px solid rgba(255,255,255,0.1)",
                    background: "rgba(10,14,22,0.6)",
                    color: "var(--ink)",
                    fontSize: "14px",
                  }}
                />
              </div>
              <div style={{ fontSize: "11px", color: "#8b95a7", marginTop: "4px" }}>
                Bande passante : {bandpassFreqMin.toFixed(1)} - {bandpassFreqMax.toFixed(1)} Hz
              </div>
            </div>
          </div>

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
                // Vérifier si cette phase a un fichier extrait correspondant (même type ET mêmes temps)
                const matchingExtraction = extractedFiles.find(
                  (f) => 
                    f.phaseType === entry.phaseType &&
                    Math.abs(f.startTime - entry.start) < 0.1 &&
                    Math.abs(f.endTime - entry.end) < 0.1
                );
                const isExtracted = entry.extracted === true || !!matchingExtraction;
                return (
                  <div
                    key={entry.id}
                    role="button"
                    tabIndex={0}
                    className={`annotation-item${isActive ? " is-editing" : ""}${isExtracted ? " is-extracted" : ""}`}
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
                      {isExtracted && (
                        <span className="extracted-badge" title="Déjà extraite">✓</span>
                      )}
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
                      <span
                        className={`annotation-link${isExtracted ? " extracted" : ""}${!canExtract ? " disabled" : ""}`}
                        role="button"
                        tabIndex={0}
                        title={!canExtract ? "Chargez CSV selle, CSV cavalier et vidéo pour extraire" : ""}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (!canExtract) {
                            alert("Pour extraire une phase, vous devez charger :\n• CSV selle\n• CSV cavalier\n• Vidéo");
                            return;
                          }
                          if (isExtracted) {
                            if (confirm("Cette phase a déjà été extraite. Voulez-vous l'extraire à nouveau ?")) {
                              extractPhase(entry);
                            }
                          } else {
                            extractPhase(entry);
                          }
                        }}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            event.stopPropagation();
                            if (!canExtract) {
                              alert("Pour extraire une phase, vous devez charger :\n• CSV selle\n• CSV cavalier\n• Vidéo");
                              return;
                            }
                            if (isExtracted) {
                              if (confirm("Cette phase a déjà été extraite. Voulez-vous l'extraire à nouveau ?")) {
                                extractPhase(entry);
                              }
                            } else {
                              extractPhase(entry);
                            }
                          }
                        }}
                      >
                        {isExtracted ? "✓ Ré-extraire" : "📦 Extraire"}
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
            <div className="media-row">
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
              <section className="plot-card switchable-panel" style={{ margin: 0 }}>
                <div className="plot-header">
                  <h3>
                    {mediaPanelTab === "sync"
                      ? "Synchronisation"
                      : "Features (fenêtre courante)"}
                  </h3>
                  <div className="panel-toggle">
                    <button
                      className={mediaPanelTab === "sync" ? "primary" : "ghost"}
                      onClick={() => setMediaPanelTab("sync")}
                    >
                      Graphique
                    </button>
                    <button
                      className={mediaPanelTab === "features" ? "primary" : "ghost"}
                      onClick={() => setMediaPanelTab("features")}
                    >
                      Features
                    </button>
                  </div>
                </div>
                {mediaPanelTab === "sync" ? (
                  <>
                    <div className="plot-subnav">
                      <button
                        className={syncGraphTab === "acc" ? "primary" : "ghost"}
                        onClick={() => setSyncGraphTab("acc")}
                      >
                        Accéléromètre
                      </button>
                      <button
                        className={syncGraphTab === "gyro" ? "primary" : "ghost"}
                        onClick={() => setSyncGraphTab("gyro")}
                      >
                        Gyroscope
                      </button>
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
                  </>
                ) : (
                  <div className="feature-panel">
                    <div className="feature-card-header">
                      <p className="muted">
                        Calculées sur {safeMetricWindow.toFixed(2)}s autour du curseur.
                      </p>
                      <label className="window-input">
                        Fenêtre (s)
                        <input
                          type="number"
                          min="0.25"
                          max="10"
                          step="0.25"
                          value={metricWindow}
                          onChange={(event) => {
                            const nextValue = Number(event.target.value);
                            if (Number.isNaN(nextValue)) {
                              setMetricWindow(DEFAULT_METRIC_WINDOW);
                            } else {
                              setMetricWindow(clamp(nextValue, 0.25, 10));
                            }
                          }}
                        />
                      </label>
                    </div>
                    <div className="feature-columns">
                      <div className="feature-card">
                        <div className="feature-card-title">
                          <h4>Saddle (CSV1)</h4>
                          <span className="feature-card-note">Source principale</span>
                        </div>
                        <dl className="feature-grid">
                          {FEATURE_METRIC_DEFS.map((definition) => (
                            <div key={`csv1-${definition.key}`}>
                              <dt>{definition.label}</dt>
                              <dd>{formatMetricValue(windowMetricsPrimary, definition)}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                      <div className={`feature-card${series2 ? "" : " is-disabled"}`}>
                        <div className="feature-card-title">
                          <h4>Vest (CSV2)</h4>
                          <span className="feature-card-note">
                            {series2 ? "Synchronisé" : "N/A"}
                          </span>
                        </div>
                        <dl className="feature-grid">
                          {FEATURE_METRIC_DEFS.map((definition) => (
                            <div key={`csv2-${definition.key}`}>
                              <dt>{definition.label}</dt>
                              <dd>{formatMetricValue(windowMetricsSecondary, definition)}</dd>
                            </div>
                          ))}
                        </dl>
                        {!series2 && (
                          <p className="feature-card-note">
                            Charge CSV cavalier pour activer cette colonne.
                          </p>
                        )}
                      </div>
                    </div>
                    <div className={`feature-card coupling-card${series2 ? "" : " is-disabled"}`}>
                      <div className="feature-card-title">
                        <h4>Couplage (Selle ↔ Cavalier)</h4>
                        <span className="feature-card-note">+/- 0.5 s</span>
                      </div>
                      {series2 ? (
                        <dl className="feature-grid coupling-grid">
                          {COUPLING_METRIC_DEFS.map((definition) => (
                            <div key={`coupling-${definition.key}`}>
                              <dt>{definition.label}</dt>
                              <dd>{formatMetricValue(crossMetrics ?? {}, definition)}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="feature-card-note">
                          Charge CSV cavalier pour calculer le couplage.
                        </p>
                      )}
                    </div>
                  </div>
                )}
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
                  <h3>Comparaison des magnitudes (Selle vs Cavalier)</h3>
                  <div style={{ fontSize: "12px", color: "#8b95a7" }}>
                    <span style={{ color: "#ff4757", fontWeight: "600" }}>
                      ■
                    </span>{" "}
                    Selle
                    <span
                      style={{
                        marginLeft: "16px",
                        color: "#2bbf6a",
                        fontWeight: "600",
                      }}
                    >
                      ■
                    </span>{" "}
                    Cavalier
                  </div>
                </div>
                <Plot
                  data={[
                    {
                      x: timesDate,
                      y: filteredMagnitude1,
                      name: "Selle",
                      mode: "lines",
                      line: { color: "#ff4757", width: 2 },
                    },
                    {
                      x: timesDate2,
                      y: filteredMagnitude2,
                      name: "Cavalier",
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
                      <h3>Différence (Selle - Cavalier)</h3>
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
                      <h3>Similarité DTW au fil du temps</h3>
                      <div style={{ fontSize: "11px", color: "#8b95a7" }}>
                        Fenêtre glissante 2s • Plus la distance est faible, plus les signaux sont similaires
                      </div>
                    </div>
                    <Plot
                      data={[
                        {
                          x: dtwOverTime?.times.map(t => new Date(t * 1000)) || [],
                          y: dtwOverTime?.distances || [],
                          name: "Distance DTW",
                          mode: "lines",
                          line: { color: "#ff4757", width: 2 },
                          yaxis: "y",
                        },
                        {
                          x: dtwOverTime?.times.map(t => new Date(t * 1000)) || [],
                          y: dtwOverTime?.correlations || [],
                          name: "Corrélation",
                          mode: "lines",
                          line: { color: "#2bbf6a", width: 2 },
                          yaxis: "y2",
                        },
                      ]}
                      layout={{
                        ...plotLayoutBase,
                        title: {
                          text: "",
                          font: { color: "#e8edf8", size: 16 },
                        },
                        yaxis: {
                          ...plotLayoutBase.yaxis,
                          title: "Distance DTW",
                          titlefont: { color: "#ff4757" },
                          tickfont: { color: "#ff4757" },
                        },
                        yaxis2: {
                          title: "Corrélation",
                          overlaying: "y",
                          side: "right",
                          titlefont: { color: "#2bbf6a" },
                          tickfont: { color: "#2bbf6a" },
                          gridcolor: "rgba(255,255,255,0.0)",
                          zeroline: true,
                          zerolinecolor: "rgba(255,255,255,0.15)",
                        },
                        shapes: [markerShape],
                        margin: { l: 60, r: 60, t: 10, b: 40 },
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

              {/* Graphique de corrélation */}
              <section className="plot-card">
                <div className="plot-header">
                  <h3>Corrélation Selle vs Cavalier</h3>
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
                      title: "Selle Magnitude (mg)",
                      type: "linear",
                      tickformat: undefined,
                    },
                    yaxis: {
                      ...plotLayoutBase.yaxis,
                      title: "Cavalier Magnitude (mg)",
                    },
                    margin: { l: 60, r: 20, t: 10, b: 50 },
                    shapes: [],
                  }}
                  config={{ displaylogo: false, responsive: true }}
                  style={{ width: "100%", height: "320px" }}
                  useResizeHandler
                  plotly={Plotly}
                />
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
                      <h3>Accélération Selle (mg)</h3>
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
                      <h3>Accélération Cavalier (mg)</h3>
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
                      <h3>Gyroscope Selle (mdps)</h3>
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
                            checked={visibleGyroTraces.magnitude}
                            onChange={(e) =>
                              setVisibleGyroTraces((prev) => ({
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
                      <h3>Gyroscope Cavalier (mdps)</h3>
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
                            checked={visibleGyroTraces2.magnitude}
                            onChange={(e) =>
                              setVisibleGyroTraces2((prev) => ({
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
                        checked={visibleGyroTraces.magnitude}
                        onChange={(e) =>
                          setVisibleGyroTraces((prev) => ({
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
                Clique sur "Charger CSV selle" pour commencer l'analyse
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
