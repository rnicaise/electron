import { useEffect, useMemo, useState } from "react";
import Plot from "react-plotly.js";
import Papa from "papaparse";

const STEPS = [
  "1. Analyse et extraction de motifs",
  "2. Analyse de bande",
  "3. Évaluation rupture",
  "4. Étape à définir",
  "5. Étape à définir",
  "6. Étape à définir",
  "7. Étape à définir",
];

const MOTIF_COLORS = ["#ff4d6d", "#ffd166", "#06d6a0"];
const PHASE_COLORS = { pas: "#2f8cff", trot: "#ffd166", galop: "#ef476f" };
const NATIVE_FMIN_HZ = 0.01;
const NATIVE_FMAX_HZ = 100;
const DEFAULT_RMS_RATIO_MIN = 0.6;
const DEFAULT_RMS_RATIO_MAX = 1.8;
const RUPTURE_MAX_POINTS = 8000;

const normalizeFieldKey = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[^a-z0-9_]/g, "");

const resolveKey = (fields, candidates) => {
  if (!fields) return null;
  const directMatch = candidates.find((key) => fields.includes(key));
  if (directMatch) return directMatch;
  const normalizedFields = fields.map((field) => ({ raw: field, norm: normalizeFieldKey(field) }));
  const normalizedCandidates = candidates.map((key) => normalizeFieldKey(key));
  const match = normalizedFields.find((field) => normalizedCandidates.includes(field.norm));
  return match ? match.raw : null;
};

const toNumber = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const cleaned = String(value).trim().replace(/\s+/g, "").replace(",", ".");
  const num = Number(cleaned);
  return Number.isNaN(num) ? null : num;
};

const parseTimeToMs = (value) => {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value * 1000 : null;
  const text = String(value).trim();
  if (!text) return null;
  const numeric = Number(text.replace(",", "."));
  if (!Number.isNaN(numeric)) return numeric * 1000;
  if (!text.includes(":")) return null;
  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3) return null;
  const secondsText = parts.pop();
  const minutesText = parts.pop();
  const hoursText = parts.length ? parts.pop() : "0";
  const seconds = Number(String(secondsText).replace(",", "."));
  const minutes = Number(minutesText);
  const hours = Number(hoursText);
  if ([seconds, minutes, hours].some((v) => Number.isNaN(v))) return null;
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
};

const median = (values) => {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
};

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
  const convertSlashes = (value) => (usesBackslash ? value.replace(/\//g, "\\") : value);

  return {
    sampleKey,
    syncFilePath: convertSlashes(syncNormalized),
    legacyPath: convertSlashes(legacyNormalized),
  };
};

const extractSyncEntry = (content, sampleKey) => {
  if (!content || typeof content !== "object" || Array.isArray(content)) return null;
  if (content.datasets && typeof content.datasets === "object" && content.datasets[sampleKey]) {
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

const readSyncEntry = async (samplePath) => {
  if (!samplePath || !window.electronAPI?.readJsonFile) return null;
  const info = deriveSyncInfo(samplePath);
  if (!info) return null;

  try {
    const syncContent = await window.electronAPI.readJsonFile(info.syncFilePath);
    const entry = extractSyncEntry(syncContent, info.sampleKey);
    if (entry) return entry;
  } catch {
    // ignore
  }

  if (!info.legacyPath) return null;
  try {
    return await window.electronAPI.readJsonFile(info.legacyPath);
  } catch {
    return null;
  }
};

const parseCsvData = (text) => {
  const parsed = Papa.parse(text, { header: true, dynamicTyping: false, skipEmptyLines: true });
  const rows = parsed.data || [];
  const fields = parsed.meta.fields || [];

  const timestampMsKey = resolveKey(fields, ["timestamp_ms", "timestamp(ms)", "timestamp[ms]", "ts_ms", "time_ms"]);
  const timestampKey = resolveKey(fields, ["timestamp"]);
  const timestampSKey = resolveKey(fields, ["timestamp_s", "timestamp(s)", "timestamp[sec]", "time_s", "time(s)", "time_sec", "elapsed_time", "elapsedtime", "seconds", "sec", "s", "time", "t"]);
  const dateKey = resolveKey(fields, ["dd/mm/yyyy", "date"]);
  const timeKey = resolveKey(fields, ["hh:mm:ss.ms", "time"]);

  const accXKey = resolveKey(fields, ["acc_x_mg", "IMU accX[mg]", "accX[mg]", "accx", "acc_x", "accxmg", "accx(g)", "accx[g]", "ax"]);
  const accYKey = resolveKey(fields, ["acc_y_mg", "IMU accY[mg]", "accY[mg]", "accy", "acc_y", "accymg", "accy(g)", "accy[g]", "ay"]);
  const accZKey = resolveKey(fields, ["acc_z_mg", "accZ[mg]", "accz", "acc_z", "acczmg", "accz(g)", "accz[g]", "az"]);
  const gyroXKey = resolveKey(fields, ["gyro_x_mdps", "gyroX[mdps]", "gyrox", "gyro_x", "gyroxmdps", "gyrox(dps)", "gyrox[dps]", "gx"]);
  const gyroYKey = resolveKey(fields, ["gyro_y_mdps", "gyroY[mdps]", "gyroy", "gyro_y", "gyroymdps", "gyroy(dps)", "gyroy[dps]", "gy"]);
  const gyroZKey = resolveKey(fields, ["gyro_z_mdps", "gyroZ[mdps]", "gyroz", "gyro_z", "gyrozmdps", "gyroz(dps)", "gyroz[dps]", "gz"]);

  const points = [];
  rows.forEach((row) => {
    let timeMs = null;
    if (timestampMsKey) {
      const ts = toNumber(row[timestampMsKey]);
      if (ts !== null) timeMs = ts;
    }
    if (timeMs === null && timestampKey) {
      const ts = toNumber(row[timestampKey]);
      if (ts !== null) timeMs = ts >= 1e10 ? ts : ts * 1000;
    }
    if (timeMs === null && timestampSKey) {
      const ts = toNumber(row[timestampSKey]);
      if (ts !== null) timeMs = ts * 1000;
    }
    if (timeMs === null && dateKey && timeKey) {
      const dateText = row[dateKey];
      const timeText = row[timeKey];
      if (dateText && timeText) {
        const [day, month, year] = String(dateText).split("/");
        const [hms, msText] = String(timeText).split(".");
        const [hour, minute, second] = hms.split(":");
        const dt = new Date(Number(year), Number(month) - 1, Number(day), Number(hour || 0), Number(minute || 0), Number(second || 0), Number(msText || 0));
        if (!Number.isNaN(dt.getTime())) timeMs = dt.getTime();
      }
    }
    if (timeMs === null && timeKey && !dateKey) timeMs = parseTimeToMs(row[timeKey]);
    if (timeMs === null) return;

    points.push({
      timeMs,
      accX: accXKey ? toNumber(row[accXKey]) : null,
      accY: accYKey ? toNumber(row[accYKey]) : null,
      accZ: accZKey ? toNumber(row[accZKey]) : null,
      gyroX: gyroXKey ? toNumber(row[gyroXKey]) : null,
      gyroY: gyroYKey ? toNumber(row[gyroYKey]) : null,
      gyroZ: gyroZKey ? toNumber(row[gyroZKey]) : null,
    });
  });

  if (!points.length) return null;
  points.sort((a, b) => a.timeMs - b.timeMs);
  const t0 = points[0].timeMs;
  const times = points.map((p) => (p.timeMs - t0) / 1000);

  const accX = points.map((p) => p.accX ?? 0);
  const accY = points.map((p) => p.accY ?? 0);
  const accZ = points.map((p) => p.accZ ?? 0);
  const gyroX = points.map((p) => p.gyroX ?? 0);
  const gyroY = points.map((p) => p.gyroY ?? 0);
  const gyroZ = points.map((p) => p.gyroZ ?? 0);

  const magnitude = accX.map((ax, i) => Math.sqrt(ax ** 2 + accY[i] ** 2 + accZ[i] ** 2));
  const magnitudeGyro = gyroX.map((gx, i) => Math.sqrt(gx ** 2 + gyroY[i] ** 2 + gyroZ[i] ** 2));

  const dt = times.slice(1).map((t, i) => t - times[i]).filter((v) => Number.isFinite(v) && v > 0);
  const sampleRate = dt.length ? 1 / (median(dt) || 1) : null;

  return { times, accX, accY, accZ, gyroX, gyroY, gyroZ, magnitude, magnitudeGyro, sampleRate };
};

const applyBandpassFilter = (signal, sampleRate, freqMin, freqMax) => {
  if (!signal?.length || !sampleRate || sampleRate <= 0) return signal || [];
  if (freqMin <= 0 || freqMax <= freqMin || freqMax >= sampleRate / 2) return signal;

  const n = signal.length;
  const windowSizeHigh = Math.max(1, Math.round(sampleRate / freqMin));
  const windowSizeLow = Math.max(1, Math.round(sampleRate / freqMax));

  const highPass = new Array(n);
  const lowPass = new Array(n);

  let sumHigh = 0;
  const halfHigh = Math.floor(windowSizeHigh / 2);
  for (let i = 0; i < Math.min(windowSizeHigh, n); i += 1) sumHigh += signal[i];

  for (let i = 0; i < n; i += 1) {
    const left = i - halfHigh;
    const right = i + halfHigh;
    if (left > 0) sumHigh -= signal[left - 1] || 0;
    if (right < n - 1) sumHigh += signal[right] || 0;
    const currentWindow = Math.min(windowSizeHigh, Math.max(1, right - Math.max(0, left) + 1));
    const avg = sumHigh / currentWindow;
    highPass[i] = signal[i] - avg;
  }

  let sumLow = 0;
  const halfLow = Math.floor(windowSizeLow / 2);
  for (let i = 0; i < Math.min(windowSizeLow, n); i += 1) sumLow += highPass[i] || 0;

  for (let i = 0; i < n; i += 1) {
    const left = i - halfLow;
    const right = i + halfLow;
    if (left > 0) sumLow -= highPass[left - 1] || 0;
    if (right < n - 1) sumLow += highPass[right] || 0;
    const currentWindow = Math.min(windowSizeLow, Math.max(1, right - Math.max(0, left) + 1));
    lowPass[i] = sumLow / currentWindow;
  }

  return lowPass;
};

const toDate = (seconds) => new Date(seconds * 1000);

const zNormalize = (values) => {
  if (!values?.length) return [];
  const mean = values.reduce((acc, value) => acc + value, 0) / values.length;
  const variance = values.reduce((acc, value) => acc + (value - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(Math.max(variance, 0));
  if (!Number.isFinite(std) || std < 1e-9) return values.map(() => 0);
  return values.map((value) => (value - mean) / std);
};

const euclideanDistance = (left, right) => {
  if (left.length !== right.length || left.length === 0) return Number.POSITIVE_INFINITY;
  let sumSq = 0;
  for (let index = 0; index < left.length; index += 1) {
    const delta = left[index] - right[index];
    sumSq += delta * delta;
  }
  return Math.sqrt(sumSq);
};

const bestSlidingDistance = (signal, template) => {
  const windowSize = template.length;
  if (!signal?.length || windowSize < 2 || signal.length < windowSize) return Number.POSITIVE_INFINITY;
  const templateNorm = zNormalize(template);
  let best = Number.POSITIVE_INFINITY;
  for (let start = 0; start <= signal.length - windowSize; start += 1) {
    const currentNorm = zNormalize(signal.slice(start, start + windowSize));
    const distance = euclideanDistance(templateNorm, currentNorm);
    if (distance < best) best = distance;
  }
  return best;
};

const computeAcRms = (values) => {
  if (!values?.length) return 0;
  const mean = values.reduce((acc, value) => acc + value, 0) / values.length;
  const meanSquareAc = values.reduce((acc, value) => {
    const centered = value - mean;
    return acc + centered * centered;
  }, 0) / values.length;
  return Math.sqrt(Math.max(meanSquareAc, 0));
};

const computePeakToPeak = (values) => {
  if (!values?.length) return 0;
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;
  values.forEach((value) => {
    if (value < minValue) minValue = value;
    if (value > maxValue) maxValue = value;
  });
  return maxValue - minValue;
};

const computeMinMax = (values) => {
  if (!values?.length) return { min: 0, max: 0 };
  let minValue = Number.POSITIVE_INFINITY;
  let maxValue = Number.NEGATIVE_INFINITY;
  values.forEach((value) => {
    if (value < minValue) minValue = value;
    if (value > maxValue) maxValue = value;
  });
  if (!Number.isFinite(minValue) || !Number.isFinite(maxValue)) return { min: 0, max: 0 };
  return { min: minValue, max: maxValue };
};

const movingAverage = (values, windowSize) => {
  if (!values?.length) return [];
  const safeWindow = Math.max(1, Math.floor(windowSize));
  if (safeWindow <= 1) return [...values];
  const half = Math.floor(safeWindow / 2);
  return values.map((_, index) => {
    const start = Math.max(0, index - half);
    const end = Math.min(values.length, index + half + 1);
    let sum = 0;
    for (let idx = start; idx < end; idx += 1) {
      sum += values[idx];
    }
    return sum / Math.max(1, end - start);
  });
};

const buildEnergyEnvelope = (signal, mode, windowSize) => {
  if (!signal?.length) return [];
  const safeSignal = signal.map((value) => (Number.isFinite(value) ? value : 0));
  const safeWindow = Math.max(1, Math.floor(windowSize));

  if (mode === "x2") {
    const power = safeSignal.map((value) => value * value);
    return movingAverage(power, safeWindow);
  }

  if (mode === "abs") {
    const absolute = safeSignal.map((value) => Math.abs(value));
    return movingAverage(absolute, safeWindow);
  }

  const power = safeSignal.map((value) => value * value);
  const smoothPower = movingAverage(power, safeWindow);
  return smoothPower.map((value) => Math.sqrt(Math.max(value, 0)));
};

const findSlidingMatchStarts = (
  signal,
  template,
  threshold,
  {
    enableAmplitudeGate = false,
    minRmsRatio = DEFAULT_RMS_RATIO_MIN,
    maxRmsRatio = DEFAULT_RMS_RATIO_MAX,
  } = {},
) => {
  const windowSize = template.length;
  if (!signal?.length || windowSize < 2 || signal.length < windowSize) return [];
  const templateNorm = zNormalize(template);
  const templateAcRms = computeAcRms(template);
  const templateP2P = computePeakToPeak(template);
  const safeMin = Math.max(0.01, Number(minRmsRatio) || DEFAULT_RMS_RATIO_MIN);
  const safeMax = Math.max(safeMin, Number(maxRmsRatio) || DEFAULT_RMS_RATIO_MAX);
  const step = Math.max(1, Math.floor(windowSize / 2));
  const starts = [];
  let start = 0;
  while (start <= signal.length - windowSize) {
    const currentSlice = signal.slice(start, start + windowSize);
    const currentNorm = zNormalize(currentSlice);
    const distance = euclideanDistance(templateNorm, currentNorm);
    if (distance <= threshold) {
      let accepted = true;
      if (enableAmplitudeGate) {
        const currentAcRms = computeAcRms(currentSlice);
        const currentP2P = computePeakToPeak(currentSlice);

        const rmsRatio = templateAcRms > 1e-9 ? currentAcRms / templateAcRms : 1;
        const p2pRatio = templateP2P > 1e-9 ? currentP2P / templateP2P : 1;

        const rmsOk = Number.isFinite(rmsRatio) && rmsRatio >= safeMin && rmsRatio <= safeMax;
        const p2pOk = Number.isFinite(p2pRatio) && p2pRatio >= safeMin && p2pRatio <= safeMax;
        accepted = rmsOk && p2pOk;
      }
      if (accepted) {
        starts.push(start);
        start += step;
      } else {
        start += 1;
      }
    } else {
      start += 1;
    }
  }
  return starts;
};

const findHighAmplitudeStarts = (
  signal,
  template,
  threshold,
  {
    minRmsRatio = DEFAULT_RMS_RATIO_MIN,
    maxRmsRatio = DEFAULT_RMS_RATIO_MAX,
  } = {},
) => {
  const windowSize = template.length;
  if (!signal?.length || windowSize < 2 || signal.length < windowSize) return [];
  const templateNorm = zNormalize(template);
  const templateAcRms = computeAcRms(template);
  const templateP2P = computePeakToPeak(template);
  const safeMin = Math.max(0.01, Number(minRmsRatio) || DEFAULT_RMS_RATIO_MIN);
  const safeMax = Math.max(safeMin, Number(maxRmsRatio) || DEFAULT_RMS_RATIO_MAX);

  const starts = [];
  for (let start = 0; start <= signal.length - windowSize; start += 1) {
    const currentSlice = signal.slice(start, start + windowSize);
    const currentNorm = zNormalize(currentSlice);
    const distance = euclideanDistance(templateNorm, currentNorm);
    if (distance > threshold) continue;

    const currentAcRms = computeAcRms(currentSlice);
    const currentP2P = computePeakToPeak(currentSlice);
    const rmsRatio = templateAcRms > 1e-9 ? currentAcRms / templateAcRms : 1;
    const p2pRatio = templateP2P > 1e-9 ? currentP2P / templateP2P : 1;

    const tooHigh = (Number.isFinite(rmsRatio) && rmsRatio > safeMax)
      || (Number.isFinite(p2pRatio) && p2pRatio > safeMax);
    const tooLow = (Number.isFinite(rmsRatio) && rmsRatio < safeMin)
      || (Number.isFinite(p2pRatio) && p2pRatio < safeMin);

    if (tooHigh && !tooLow) {
      starts.push(start);
    }
  }

  return starts;
};

const classifySignalAgainstMotifLibrary = (
  signal,
  motifs,
  {
    amplitudeGateEnabled = true,
    rmsRatioMin = DEFAULT_RMS_RATIO_MIN,
    rmsRatioMax = DEFAULT_RMS_RATIO_MAX,
  } = {},
) => {
  const safeSignal = signal?.map((value) => (Number.isFinite(value) ? value : 0)) || [];
  if (safeSignal.length < 10) {
    return {
      predictedLabel: "inconnu",
      confidence: 0,
      scores: { pas: 0, trot: 0, galop: 0 },
      matchedByPhase: { pas: 0, trot: 0, galop: 0 },
      matchedMotifs: [],
      coverageRatio: 0,
      highAmplitudeFlags: [],
    };
  }

  const scores = { pas: 0, trot: 0, galop: 0 };
  const matchedByPhase = { pas: 0, trot: 0, galop: 0 };
  const motifMatches = [];
  const highAmplitudeFlags = [];
  const covered = new Array(safeSignal.length).fill(false);

  motifs.forEach((motif) => {
    const label = String(motif.phase_label || "").toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(scores, label)) return;

    const motifVector = Array.isArray(motif.motif_vector) ? motif.motif_vector.map(Number) : [];
    if (motifVector.length < 2 || safeSignal.length < motifVector.length) return;

    const bestDistance = bestSlidingDistance(safeSignal, motifVector);
    const threshold = Number(motif.match_threshold ?? 2);
    const starts = findSlidingMatchStarts(safeSignal, motifVector, threshold, {
      enableAmplitudeGate: amplitudeGateEnabled,
      minRmsRatio: rmsRatioMin,
      maxRmsRatio: rmsRatioMax,
    });
    const matches = starts.length;
    if (matches <= 0) return;

    const weight = 1 + Math.log1p(Number(motif.occurrence_count ?? 1));
    const contribution = (matches * weight) / (1 + bestDistance);
    scores[label] += contribution;
    matchedByPhase[label] += matches;

    starts.forEach((start) => {
      for (let idx = start; idx < Math.min(safeSignal.length, start + motifVector.length); idx += 1) {
        covered[idx] = true;
      }
    });

    motifMatches.push({
      id: motif.id,
      phaseLabel: label,
      axis: motif.axis,
      distance: bestDistance,
      threshold,
      matchCount: matches,
      starts,
      windowSize: motifVector.length,
      motifVector,
      occurrenceCount: Number(motif.occurrence_count ?? 0),
    });

    if (label === "galop" && amplitudeGateEnabled) {
      const highStarts = findHighAmplitudeStarts(safeSignal, motifVector, threshold, {
        minRmsRatio: rmsRatioMin,
        maxRmsRatio: rmsRatioMax,
      });
      if (highStarts.length) {
        highAmplitudeFlags.push({
          motifId: motif.id,
          starts: highStarts,
          windowSize: motifVector.length,
        });
      }
    }
  });

  motifMatches.sort((a, b) => b.matchCount - a.matchCount || a.distance - b.distance);
  const ordered = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [predictedLabel, predictedScore] = ordered[0] || ["inconnu", 0];
  const secondScore = ordered[1]?.[1] || 0;
  const confidence = predictedScore > 0 ? predictedScore / (predictedScore + secondScore + 1e-9) : 0;
  const coveredCount = covered.filter(Boolean).length;
  const coverageRatio = safeSignal.length > 0 ? coveredCount / safeSignal.length : 0;

  return {
    predictedLabel,
    confidence,
    scores,
    matchedByPhase,
    matchedMotifs: motifMatches,
    coverageRatio,
    highAmplitudeFlags,
  };
};

export default function AnalyseAdhoc() {
  const [samples, setSamples] = useState([]);
  const [selectedUid, setSelectedUid] = useState("");
  const [activeStep, setActiveStep] = useState(0);

  const [riderData, setRiderData] = useState(null);
  const [saddleData, setSaddleData] = useState(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [riderPath, setRiderPath] = useState("");
  const [saddlePath, setSaddlePath] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [csvOffsetSec, setCsvOffsetSec] = useState(0);
  const [syncInfo, setSyncInfo] = useState("");

  const [filterEnabled, setFilterEnabled] = useState(true);
  const [freqMin, setFreqMin] = useState(NATIVE_FMIN_HZ);
  const [freqMax, setFreqMax] = useState(NATIVE_FMAX_HZ);
  const [selectedAxis, setSelectedAxis] = useState("a");
  const [stumpyWindowSize, setStumpyWindowSize] = useState(80);
  const [stumpyLoading, setStumpyLoading] = useState(false);
  const [stumpyResult, setStumpyResult] = useState(null);
  const [stumpyInput, setStumpyInput] = useState(null);
  const [stumpyError, setStumpyError] = useState("");
  const [phaseLabelForLibrary, setPhaseLabelForLibrary] = useState("trot");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryInfo, setLibraryInfo] = useState("");
  const [bandAnalysisResult, setBandAnalysisResult] = useState(null);
  const [bandPhaseFilter, setBandPhaseFilter] = useState("all");
  const [amplitudeGateEnabled, setAmplitudeGateEnabled] = useState(true);
  const [rmsRatioMin, setRmsRatioMin] = useState(DEFAULT_RMS_RATIO_MIN);
  const [rmsRatioMax, setRmsRatioMax] = useState(DEFAULT_RMS_RATIO_MAX);
  const [ruptureLoading, setRuptureLoading] = useState(false);
  const [ruptureError, setRuptureError] = useState("");
  const [ruptureResult, setRuptureResult] = useState(null);
  const [ruptureAlgo, setRuptureAlgo] = useState("pelt");
  const [ruptureModel, setRuptureModel] = useState("l2");
  const [rupturePenalty, setRupturePenalty] = useState(8);
  const [ruptureNumBreaks, setRuptureNumBreaks] = useState(4);
  const [ruptureMinSize, setRuptureMinSize] = useState(20);
  const [ruptureJump, setRuptureJump] = useState(1);
  const [ruptureFastMode, setRuptureFastMode] = useState(false);
  const [ruptureEnvelopeMode, setRuptureEnvelopeMode] = useState("rms");
  const [ruptureSmoothWindow, setRuptureSmoothWindow] = useState(21);
  const [ruptureMinGapSec, setRuptureMinGapSec] = useState(0.35);
  const [rupturePhaseBusy, setRupturePhaseBusy] = useState(false);
  const [rupturePhaseInfo, setRupturePhaseInfo] = useState("");
  const [rupturePhaseResult, setRupturePhaseResult] = useState(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const applySyncOffsetFromPaths = async (saddleCsvPath, riderCsvPath) => {
    const saddleSync = await readSyncEntry(saddleCsvPath);
    const riderSync = await readSyncEntry(riderCsvPath);

    if (Number.isFinite(saddleSync?.csv2Offset)) {
      setCsvOffsetSec(saddleSync.csv2Offset);
      setSyncInfo(`Recalage JSON: csv2Offset=${saddleSync.csv2Offset.toFixed(3)}s (depuis selle)`);
      return;
    }
    if (Number.isFinite(riderSync?.csv2Offset)) {
      setCsvOffsetSec(riderSync.csv2Offset);
      setSyncInfo(`Recalage JSON: csv2Offset=${riderSync.csv2Offset.toFixed(3)}s (depuis cavalier)`);
      return;
    }

    if (Number.isFinite(saddleSync?.offset) && Number.isFinite(riderSync?.offset)) {
      const delta = riderSync.offset - saddleSync.offset;
      setCsvOffsetSec(delta);
      setSyncInfo(`Recalage JSON: delta(offset rider-saddle)=${delta.toFixed(3)}s`);
      return;
    }

    setCsvOffsetSec(0);
    setSyncInfo("Aucun recalage JSON trouvé (offset = 0s)");
  };

  useEffect(() => {
    async function loadSamples() {
      try {
        const localList = await window.electronAPI.listSamples();
        const localSamples = localList
          .filter((s) => s.csvSaddleFile || s.csvRiderFile)
          .map((s) => ({ ...s, source: "local", uid: `local_${s.baseName}` }));

        let cloudSamples = [];
        try {
          const cloudResult = await window.electronAPI.cloudListSamples();
          if (cloudResult.success && cloudResult.samples) {
            cloudSamples = cloudResult.samples.map((s) => ({
              baseName: s.id,
              displayName: s.name,
              dateStr: s.uploaded_at ? new Date(s.uploaded_at).toLocaleString("fr-FR") : "",
              source: "cloud",
              uid: `cloud_${s.id}`,
              cloudId: s.id,
            }));
          }
        } catch {
          // cloud optionnelle
        }

        setSamples([...localSamples, ...cloudSamples]);
      } catch (e) {
        setError(`Impossible de charger les samples: ${e.message}`);
      }
    }

    loadSamples();
  }, []);

  const loadFromSample = async () => {
    const sample = samples.find((s) => s.uid === selectedUid);
    if (!sample) return;

    setLoading(true);
    setError("");
    try {
      let riderCsvPath = sample.csvRiderFile || null;
      let saddleCsvPath = sample.csvSaddleFile || null;
      let resolvedVideo = sample.videoFile || null;

      if (sample.source === "cloud") {
        const dl = await window.electronAPI.cloudDownloadSample({ sampleId: sample.cloudId });
        if (!dl.success) throw new Error(dl.error || "Téléchargement cloud impossible");
        riderCsvPath = dl.csvRiderPath || riderCsvPath;
        saddleCsvPath = dl.csvSaddlePath || saddleCsvPath;
        resolvedVideo = dl.videoPath || resolvedVideo;
      }

      if (!riderCsvPath || !saddleCsvPath) {
        throw new Error("Le sample doit contenir au minimum un CSV cavalier et un CSV selle.");
      }

      const riderText = await window.electronAPI.readFile(riderCsvPath);
      const saddleText = await window.electronAPI.readFile(saddleCsvPath);
      const parsedRider = parseCsvData(riderText);
      const parsedSaddle = parseCsvData(saddleText);
      if (!parsedRider || !parsedSaddle) throw new Error("Parsing CSV impossible.");

      setRiderData(parsedRider);
      setSaddleData(parsedSaddle);
      setRiderPath(riderCsvPath);
      setSaddlePath(saddleCsvPath);
      await applySyncOffsetFromPaths(saddleCsvPath, riderCsvPath);

      if (resolvedVideo) {
        const mediaUrl = await window.electronAPI.toMediaUrl(resolvedVideo);
        setVideoUrl(mediaUrl || "");
        setVideoPath(resolvedVideo);
      }
    } catch (e) {
      setError(e.message || "Erreur chargement sample");
    } finally {
      setLoading(false);
    }
  };

  const loadManualCsv = async (target) => {
    setError("");
    try {
      const filePath = await window.electronAPI.openCsv();
      if (!filePath) return;
      const text = await window.electronAPI.readFile(filePath);
      const parsed = parseCsvData(text);
      if (!parsed) throw new Error("CSV invalide");
      if (target === "rider") {
        setRiderData(parsed);
        setRiderPath(filePath);
        if (saddlePath) {
          await applySyncOffsetFromPaths(saddlePath, filePath);
        }
      } else {
        setSaddleData(parsed);
        setSaddlePath(filePath);
        if (riderPath) {
          await applySyncOffsetFromPaths(filePath, riderPath);
        }
      }
    } catch (e) {
      setError(e.message || "Erreur import CSV");
    }
  };

  const loadManualVideo = async () => {
    setError("");
    try {
      const filePath = await window.electronAPI.openVideo();
      if (!filePath) return;
      const mediaUrl = await window.electronAPI.toMediaUrl(filePath);
      setVideoPath(filePath);
      setVideoUrl(mediaUrl || "");
    } catch (e) {
      setError(e.message || "Erreur chargement vidéo");
    }
  };

  const filtered = useMemo(() => {
    if (!riderData || !saddleData) return null;

    const riderRate = riderData.sampleRate || 100;
    const saddleRate = saddleData.sampleRate || 100;

    const axisKey = selectedAxis === "y"
      ? "accY"
      : selectedAxis === "z"
        ? "accZ"
        : "magnitude";
    const riderAxisRaw = riderData[axisKey] || [];
    const saddleAxisRaw = saddleData[axisKey] || [];

    const safeFmin = Math.max(NATIVE_FMIN_HZ, Number.isFinite(freqMin) ? freqMin : NATIVE_FMIN_HZ);
    const safeFmax = Math.max(safeFmin + 0.01, Math.min(NATIVE_FMAX_HZ, Number.isFinite(freqMax) ? freqMax : NATIVE_FMAX_HZ));

    const riderAcc = filterEnabled ? applyBandpassFilter(riderAxisRaw, riderRate, safeFmin, safeFmax) : riderAxisRaw;
    const saddleAcc = filterEnabled ? applyBandpassFilter(saddleAxisRaw, saddleRate, safeFmin, safeFmax) : saddleAxisRaw;

    return { riderAcc, saddleAcc };
  }, [riderData, saddleData, filterEnabled, freqMin, freqMax, selectedAxis]);

  const baseLayout = {
    paper_bgcolor: "#0f1419",
    plot_bgcolor: "#0f1419",
    font: { color: "#e8edf8" },
    margin: { l: 55, r: 45, t: 40, b: 40 },
    height: 300,
    legend: { orientation: "h", y: 1.1 },
    xaxis: { type: "date", gridcolor: "#2a3042" },
    yaxis: { gridcolor: "#2a3042" },
  };

  const selectStyle = {
    width: "100%",
    padding: "8px 12px",
    background: "#1a1f2e",
    border: "1px solid #2a3042",
    borderRadius: "6px",
    color: "#e8edf8",
    fontSize: "14px",
  };

  const hasStep1Data = riderData && saddleData;
  const riderTimesAligned = useMemo(
    () => (riderData?.times || []).map((t) => t + csvOffsetSec),
    [riderData, csvOffsetSec],
  );

  const runStumpy = async () => {
    setStumpyError("");
    setStumpyResult(null);
    setLibraryInfo("");
    setBandAnalysisResult(null);

    if (!window.electronAPI?.runStumpyAnalysis) {
      setStumpyError("API STUMPY indisponible. Vérifie preload/main et redémarre Electron.");
      return;
    }

    if (!filtered?.saddleAcc?.length || !filtered?.riderAcc?.length) {
      setStumpyError("Charge les 2 CSV avant de lancer STUMPY.");
      return;
    }

    const leftInput = filtered.saddleAcc.map((v) => (Number.isFinite(v) ? v : 0));
    const rightInput = filtered.riderAcc.map((v) => (Number.isFinite(v) ? v : 0));
    if (leftInput.length < 3 || rightInput.length < 3) {
      setStumpyError("Signaux trop courts pour STUMPY.");
      return;
    }

    setStumpyLoading(true);
    try {
      const result = await window.electronAPI.runStumpyAnalysis({
        left: leftInput,
        right: rightInput,
        windowSize: Number(stumpyWindowSize) || 80,
        topK: 3,
      });

      if (!result?.ok) throw new Error(result?.error || "Erreur STUMPY");
      setStumpyResult(result);
      setStumpyInput({ left: leftInput, right: rightInput });
    } catch (e) {
      setStumpyError(e.message || "Impossible de lancer STUMPY");
    } finally {
      setStumpyLoading(false);
    }
  };

  const saveTopMotifsToLibrary = async () => {
    setLibraryInfo("");
    if (!window.electronAPI?.cloudSavePhaseMotifs) {
      setLibraryInfo("API cloudSavePhaseMotifs indisponible");
      return;
    }
    if (!stumpyResult?.topMotifs?.length || !stumpyInput?.left?.length) {
      setLibraryInfo("Lance STUMPY avant d'enregistrer des motifs");
      return;
    }

    const leftSignal = stumpyInput.left;
    const windowSize = Number(stumpyResult.windowSize) || 0;
    const motifs = stumpyResult.topMotifs
      .slice(0, 3)
      .map((motif) => {
        const leftStart = Number(motif.leftIndex);
        if (!Number.isFinite(leftStart)) return null;
        const motifVector = leftSignal.slice(leftStart, leftStart + windowSize);
        if (motifVector.length !== windowSize) return null;

        return {
          rank: motif.rank,
          distance: Number(motif.distance || 0),
          threshold: Number(motif.threshold ?? Math.max((Number(motif.distance) || 0) * 1.5, 2)),
          occurrenceCount: Number(motif.leftOccurrenceCount ?? motif.occurrenceCount ?? 0),
          motifVector,
          metadata: {
            leftIndex: leftStart,
            rightIndex: Number(motif.rightIndex),
          },
        };
      })
      .filter(Boolean);

    if (!motifs.length) {
      setLibraryInfo("Impossible de construire les motifs à sauvegarder");
      return;
    }

    setLibraryBusy(true);
    try {
      const response = await window.electronAPI.cloudSavePhaseMotifs({
        phaseLabel: phaseLabelForLibrary,
        motifs,
        params: {
          axis: selectedAxis,
          fmin: Number(freqMin),
          fmax: Number(freqMax),
          windowSize,
        },
        sourceSample: saddlePath ? saddlePath.split("/").pop() : null,
      });
      if (!response?.success) throw new Error(response?.error || "Sauvegarde cloud impossible");
      setLibraryInfo(`✅ ${response.count || motifs.length} motifs enregistrés pour '${phaseLabelForLibrary}'`);
    } catch (e) {
      setLibraryInfo(`❌ ${e.message || "Erreur sauvegarde motifs"}`);
    } finally {
      setLibraryBusy(false);
    }
  };

  const analyzeBandAgainstLibrary = async () => {
    setLibraryInfo("");
    if (!window.electronAPI?.cloudListPhaseMotifs) {
      setLibraryInfo("API cloudListPhaseMotifs indisponible");
      return;
    }
    const signal = filtered?.saddleAcc?.map((v) => (Number.isFinite(v) ? v : 0)) || [];
    if (signal.length < 10) {
      setLibraryInfo("Signal selle trop court pour tester la bibliothèque");
      return;
    }

    setLibraryBusy(true);
    try {
      const response = await window.electronAPI.cloudListPhaseMotifs({ axis: selectedAxis });
      if (!response?.success) throw new Error(response?.error || "Lecture cloud impossible");

      const motifs = response.motifs || [];
      if (!motifs.length) {
        setLibraryInfo("Aucun motif enregistré pour cet axe");
        setBandAnalysisResult(null);
        return;
      }

      const classification = classifySignalAgainstMotifLibrary(signal, motifs, {
        amplitudeGateEnabled,
        rmsRatioMin,
        rmsRatioMax,
      });

      setBandAnalysisResult({
        predictedLabel: classification.predictedLabel,
        confidence: classification.confidence,
        scores: classification.scores,
        matchedByPhase: classification.matchedByPhase,
        motifCount: motifs.length,
        matchedMotifs: classification.matchedMotifs,
        coverageRatio: classification.coverageRatio,
        highAmplitudeFlags: classification.highAmplitudeFlags,
        amplitudeGate: {
          enabled: amplitudeGateEnabled,
          min: rmsRatioMin,
          max: rmsRatioMax,
        },
      });
      setLibraryInfo(`Analyse terminée sur ${motifs.length} motifs de la bibliothèque`);
    } catch (e) {
      setLibraryInfo(`❌ ${e.message || "Erreur test bibliothèque"}`);
      setBandAnalysisResult(null);
    } finally {
      setLibraryBusy(false);
    }
  };

  const analyzeRuptureSubPhases = async () => {
    setRupturePhaseInfo("");
    setRupturePhaseResult(null);

    if (!window.electronAPI?.cloudListPhaseMotifs) {
      setRupturePhaseInfo("API cloudListPhaseMotifs indisponible");
      return;
    }
    if (!ruptureResult?.breakpoints?.length) {
      setRupturePhaseInfo("Lance d'abord l'évaluation rupture pour obtenir les sous-phases.");
      return;
    }

    setRupturePhaseBusy(true);
    try {
      const response = await window.electronAPI.cloudListPhaseMotifs({ axis: "a" });
      if (!response?.success) throw new Error(response?.error || "Lecture cloud impossible");

      const motifs = response.motifs || [];
      if (!motifs.length) {
        setRupturePhaseInfo("Aucun motif enregistré pour cet axe");
        return;
      }

      const signal = ruptureClassificationSignal.map((value) => (Number.isFinite(value) ? value : 0));
      if (!signal.length) {
        setRupturePhaseInfo("Signal A (magnitude) indisponible pour la classification des sous-phases.");
        return;
      }
      const cleanBreakpoints = [...(ruptureResult.breakpoints || [])]
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value > 0 && value <= signal.length)
        .sort((a, b) => a - b);
      const uniqueBreakpoints = [...new Set(cleanBreakpoints)];
      if (!uniqueBreakpoints.length || uniqueBreakpoints[uniqueBreakpoints.length - 1] !== signal.length) {
        uniqueBreakpoints.push(signal.length);
      }

      const segments = [];
      let previous = 0;
      uniqueBreakpoints.forEach((bp, segmentIndex) => {
        const end = Math.max(previous + 1, Math.floor(bp));
        const start = previous;
        const segmentSignal = signal.slice(start, end);
        const classification = classifySignalAgainstMotifLibrary(segmentSignal, motifs, {
          amplitudeGateEnabled,
          rmsRatioMin,
          rmsRatioMax,
        });

        const startTimeSec = saddleData?.times?.[Math.min(start, Math.max(0, (saddleData?.times?.length || 1) - 1))] ?? 0;
        const endTimeSec = saddleData?.times?.[Math.min(end - 1, Math.max(0, (saddleData?.times?.length || 1) - 1))] ?? startTimeSec;

        segments.push({
          id: segmentIndex + 1,
          start,
          end,
          length: Math.max(0, end - start),
          startTimeSec,
          endTimeSec,
          predictedLabel: classification.predictedLabel,
          confidence: classification.confidence,
          scores: classification.scores,
          coverageRatio: classification.coverageRatio,
          matchedCount: classification.matchedMotifs.length,
        });

        previous = end;
      });

      const counts = { pas: 0, trot: 0, galop: 0, inconnu: 0 };
      segments.forEach((segment) => {
        const key = Object.prototype.hasOwnProperty.call(counts, segment.predictedLabel)
          ? segment.predictedLabel
          : "inconnu";
        counts[key] += 1;
      });

      setRupturePhaseResult({
        motifCount: motifs.length,
        segments,
        counts,
      });
      setRupturePhaseInfo(`Classification terminée sur ${segments.length} sous-phases (base: A magnitude, comme l'analyse de bande)`);
    } catch (error) {
      setRupturePhaseInfo(`❌ ${error.message || "Erreur classification sous-phases"}`);
      setRupturePhaseResult(null);
    } finally {
      setRupturePhaseBusy(false);
    }
  };

  const bandOverlayTraces = useMemo(() => {
    if (!bandAnalysisResult?.matchedMotifs?.length || !saddleData?.times?.length || !filtered?.saddleAcc?.length) {
      return [];
    }

    const filteredMatches = bandAnalysisResult.matchedMotifs.filter((match) =>
      bandPhaseFilter === "all" ? true : match.phaseLabel === bandPhaseFilter,
    );

    const tracesByPhase = {
      pas: { x: [], y: [] },
      trot: { x: [], y: [] },
      galop: { x: [], y: [] },
    };

    filteredMatches.forEach((match) => {
      const phase = match.phaseLabel;
      if (!tracesByPhase[phase]) return;
      match.starts.forEach((start) => {
        const end = start + match.windowSize;
        const xSlice = saddleData.times.slice(start, end).map(toDate);
        const ySlice = filtered.saddleAcc.slice(start, end);
        if (xSlice.length !== match.windowSize || ySlice.length !== match.windowSize) return;
        tracesByPhase[phase].x.push(...xSlice, null);
        tracesByPhase[phase].y.push(...ySlice, null);
      });
    });

    return Object.entries(tracesByPhase)
      .filter(([, data]) => data.x.length > 0)
      .map(([phase, data]) => ({
        x: data.x,
        y: data.y,
        type: "scatter",
        mode: "lines",
        name: `Zones ${phase}`,
        line: { color: PHASE_COLORS[phase], width: 3 },
        opacity: 0.9,
      }));
  }, [bandAnalysisResult, bandPhaseFilter, saddleData, filtered]);

  const highAmplitudeFlagTrace = useMemo(() => {
    if (!bandAnalysisResult?.highAmplitudeFlags?.length || !saddleData?.times?.length || !filtered?.saddleAcc?.length) {
      return null;
    }

    const x = [];
    const y = [];

    bandAnalysisResult.highAmplitudeFlags.forEach((flag) => {
      flag.starts.forEach((start) => {
        const end = start + flag.windowSize;
        const xSlice = saddleData.times.slice(start, end).map(toDate);
        const ySlice = filtered.saddleAcc.slice(start, end);
        if (xSlice.length !== flag.windowSize || ySlice.length !== flag.windowSize) return;
        x.push(...xSlice, null);
        y.push(...ySlice, null);
      });
    });

    if (!x.length || !y.length) return null;

    return {
      x,
      y,
      type: "scatter",
      mode: "lines",
      name: "⚠ RMS > galop attendu",
      line: { color: "#ffffff", width: 2, dash: "dot" },
      opacity: 0.9,
    };
  }, [bandAnalysisResult, saddleData, filtered]);

  const ruptureInputSignal = useMemo(() => {
    const base = filtered?.saddleAcc || [];
    if (!base.length) return [];
    const windowSize = Math.max(1, Number(ruptureSmoothWindow) || 1);
    return buildEnergyEnvelope(base, ruptureEnvelopeMode, windowSize);
  }, [filtered, ruptureEnvelopeMode, ruptureSmoothWindow]);

  const ruptureClassificationSignal = useMemo(() => {
    if (!saddleData?.magnitude?.length) return [];
    const sampleRate = saddleData.sampleRate || 100;
    const safeFmin = Math.max(NATIVE_FMIN_HZ, Number.isFinite(freqMin) ? freqMin : NATIVE_FMIN_HZ);
    const safeFmax = Math.max(safeFmin + 0.01, Math.min(NATIVE_FMAX_HZ, Number.isFinite(freqMax) ? freqMax : NATIVE_FMAX_HZ));
    const base = saddleData.magnitude.map((value) => (Number.isFinite(value) ? value : 0));
    return filterEnabled ? applyBandpassFilter(base, sampleRate, safeFmin, safeFmax) : base;
  }, [saddleData, filterEnabled, freqMin, freqMax]);

  const runRuptureAnalysis = async () => {
    setRuptureError("");
    setRuptureResult(null);
    if (!window.electronAPI?.runRupturesAnalysis) {
      setRuptureError("API runRupturesAnalysis indisponible");
      return;
    }

    const sourceSignal = ruptureInputSignal.map((v) => (Number.isFinite(v) ? v : 0));
    if (sourceSignal.length < 20) {
      setRuptureError("Signal selle trop court pour l'évaluation de rupture");
      return;
    }

    const stride = ruptureFastMode && sourceSignal.length > RUPTURE_MAX_POINTS
      ? Math.ceil(sourceSignal.length / RUPTURE_MAX_POINTS)
      : 1;
    const signal = stride > 1
      ? sourceSignal.filter((_, index) => index % stride === 0)
      : sourceSignal;

    const requestedMinSize = Math.max(2, Number(ruptureMinSize) || 20);
    const requestedJump = Math.max(1, Number(ruptureJump) || 1);
    const effectiveMinSize = Math.max(2, Math.round(requestedMinSize / stride));
    let effectiveJump = Math.max(1, Math.round(requestedJump / stride));
    if (ruptureModel === "rbf") {
      effectiveJump = Math.max(5, effectiveJump);
    }
    const sampleRate = saddleData?.sampleRate || 100;
    const effectiveSampleRate = sampleRate / stride;
    const requestedSmoothWindow = Math.max(1, Number(ruptureSmoothWindow) || 1);
    const effectiveSmoothWindow = Math.max(1, Math.round(requestedSmoothWindow / stride));
    const requestedMinGapSecSafe = Math.max(0, Number(ruptureMinGapSec) || 0);
    const effectiveMinGap = Math.max(1, Math.round(requestedMinGapSecSafe * effectiveSampleRate));

    setRuptureLoading(true);
    try {
      const result = await window.electronAPI.runRupturesAnalysis({
        signal,
        algo: ruptureAlgo,
        model: ruptureModel,
        penalty: Number(rupturePenalty),
        usePenaltyForBinseg: true,
        numBreaks: Number(ruptureNumBreaks),
        minSize: effectiveMinSize,
        jump: effectiveJump,
        smoothWindow: 1,
        minGap: effectiveMinGap,
        assistLowEnergy: true,
        lowEnergyRatio: 0.35,
        lowEnergyWindow: Math.max(5, effectiveSmoothWindow),
        lowEnergyMinRun: Math.max(2, Math.round(effectiveMinGap / 3)),
        timeoutMs: ruptureModel === "rbf" ? 20000 : 30000,
      });

      if (!result?.ok) {
        throw new Error(result?.error || "Erreur ruptures");
      }

      const remapIndex = (value) => {
        const idx = Number(value);
        if (!Number.isFinite(idx)) return null;
        const mapped = Math.min(sourceSignal.length, Math.max(1, Math.round(idx * stride)));
        return mapped;
      };

      const mappedBreakpoints = (result.breakpoints || [])
        .map(remapIndex)
        .filter((value) => Number.isFinite(value));
      const mappedBreakpointsWithoutEnd = (result.breakpointsWithoutEnd || [])
        .map(remapIndex)
        .filter((value) => Number.isFinite(value) && value < sourceSignal.length);

      const mappedSegments = (result.segments || []).map((segment) => {
        const mappedStart = remapIndex(segment.start) ?? 1;
        const mappedEndRaw = remapIndex(segment.end) ?? sourceSignal.length;
        const mappedEnd = Math.max(mappedStart, Math.min(sourceSignal.length, mappedEndRaw));
        return {
          ...segment,
          start: mappedStart,
          end: mappedEnd,
          length: Math.max(0, mappedEnd - mappedStart),
        };
      });

      setRuptureResult({
        ...result,
        breakpoints: mappedBreakpoints,
        breakpointsWithoutEnd: mappedBreakpointsWithoutEnd,
        segments: mappedSegments,
        sourceSignalLength: sourceSignal.length,
        analyzedSignalLength: signal.length,
        downsampleStride: stride,
        requestedMinSize,
        requestedJump,
        effectiveMinSize,
        effectiveJump,
        requestedSmoothWindow,
        effectiveSmoothWindow,
        requestedMinGapSec: requestedMinGapSecSafe,
        effectiveMinGap,
        fastMode: ruptureFastMode,
        envelopeMode: ruptureEnvelopeMode,
      });
    } catch (e) {
      setRuptureError(e.message || "Impossible de lancer l'évaluation de rupture");
      setRuptureResult(null);
    } finally {
      setRuptureLoading(false);
    }
  };

  const ruptureBreakTrace = useMemo(() => {
    if (!ruptureResult?.breakpointsWithoutEnd?.length || !saddleData?.times?.length || !ruptureInputSignal?.length) {
      return null;
    }

    const signalValues = ruptureInputSignal;
    const { min: yMin, max: yMax } = computeMinMax(signalValues);
    const x = [];
    const y = [];

    ruptureResult.breakpointsWithoutEnd.forEach((bp) => {
      const idx = Number(bp);
      if (!Number.isFinite(idx) || idx <= 0 || idx >= saddleData.times.length) return;
      const t = toDate(saddleData.times[idx]);
      x.push(t, t, null);
      y.push(yMin, yMax, null);
    });

    if (!x.length) return null;

    return {
      x,
      y,
      type: "scatter",
      mode: "lines",
      name: "Ruptures",
      line: { color: "#ffffff", width: 2, dash: "dashdot" },
      opacity: 0.9,
    };
  }, [ruptureResult, saddleData, ruptureInputSignal]);

  const rupturePhaseOverlayTraces = useMemo(() => {
    if (!rupturePhaseResult?.segments?.length || !saddleData?.times?.length || !ruptureInputSignal?.length) {
      return [];
    }

    const tracesByPhase = {
      pas: { x: [], y: [] },
      trot: { x: [], y: [] },
      galop: { x: [], y: [] },
    };

    rupturePhaseResult.segments.forEach((segment) => {
      const phase = String(segment.predictedLabel || "").toLowerCase();
      if (!tracesByPhase[phase]) return;
      const start = Math.max(0, Number(segment.start) || 0);
      const end = Math.min(ruptureInputSignal.length, Number(segment.end) || 0);
      if (end <= start) return;
      const xSlice = saddleData.times.slice(start, end).map(toDate);
      const ySlice = ruptureInputSignal.slice(start, end);
      if (!xSlice.length || !ySlice.length) return;
      tracesByPhase[phase].x.push(...xSlice, null);
      tracesByPhase[phase].y.push(...ySlice, null);
    });

    return Object.entries(tracesByPhase)
      .filter(([, values]) => values.x.length > 0)
      .map(([phase, values]) => ({
        x: values.x,
        y: values.y,
        type: "scatter",
        mode: "lines",
        name: `Sous-phase ${phase}`,
        line: { color: PHASE_COLORS[phase], width: 3 },
        opacity: 0.9,
      }));
  }, [rupturePhaseResult, saddleData, ruptureInputSignal]);

  const topMotifPlots = useMemo(() => {
    if (!stumpyResult?.topMotifs?.length || !stumpyInput?.left?.length || !stumpyInput?.right?.length) return [];

    const leftValues = stumpyInput.left;
    const rightValues = stumpyInput.right;
    const windowSize = Number(stumpyResult.windowSize) || 0;
    if (windowSize < 2) return [];

    return stumpyResult.topMotifs
      .slice(0, 3)
      .map((motif) => {
        const leftStart = Number(motif.leftIndex);
        const rightStart = Number(motif.rightIndex);
        if (!Number.isFinite(leftStart) || !Number.isFinite(rightStart)) return null;

        const leftWindow = leftValues.slice(leftStart, leftStart + windowSize);
        const rightWindow = rightValues.slice(rightStart, rightStart + windowSize);
        if (leftWindow.length !== windowSize || rightWindow.length !== windowSize) return null;

        return {
          rank: motif.rank,
          distance: motif.distance,
          occurrenceCount: motif.occurrenceCount || 0,
          leftStart,
          rightStart,
          x: Array.from({ length: windowSize }, (_, idx) => idx),
          leftWindow,
          rightWindow,
        };
      })
      .filter(Boolean);
  }, [stumpyResult, stumpyInput]);

  const motifOverlayTraces = useMemo(() => {
    if (!stumpyResult?.topMotifs?.length || !filtered?.saddleAcc?.length) {
      return { saddleTraces: [], riderTraces: [] };
    }

    const windowSize = Number(stumpyResult.windowSize) || 0;
    if (windowSize < 2) return { saddleTraces: [], riderTraces: [] };

    const saddleTraces = [];
    const riderTraces = [];

    const buildSegments = (starts, times, values) => {
      const x = [];
      const y = [];
      starts.forEach((startIdx) => {
        const start = Number(startIdx);
        if (!Number.isFinite(start)) return;
        const timeSlice = times.slice(start, start + windowSize);
        const valueSlice = values.slice(start, start + windowSize);
        if (timeSlice.length !== windowSize || valueSlice.length !== windowSize) return;
        x.push(...timeSlice.map(toDate), null);
        y.push(...valueSlice, null);
      });
      return { x, y };
    };

    stumpyResult.topMotifs.slice(0, 3).forEach((motif, index) => {
      const color = MOTIF_COLORS[index % MOTIF_COLORS.length];

      const saddleStarts = Array.isArray(motif.leftOccurrences) && motif.leftOccurrences.length
        ? motif.leftOccurrences
        : [motif.leftIndex];
      const saddleSegments = buildSegments(saddleStarts, saddleData.times, filtered.saddleAcc);

      if (saddleSegments.x.length && saddleSegments.y.length) {
        saddleTraces.push({
          x: saddleSegments.x,
          y: saddleSegments.y,
          name: `Motif ${motif.rank} (occ selle=${motif.leftOccurrenceCount ?? motif.occurrenceCount ?? 0})`,
          type: "scatter",
          mode: "lines",
          line: { color, width: 4 },
          opacity: 0.95,
        });
      }
    });

    return { saddleTraces, riderTraces };
  }, [stumpyResult, saddleData, filtered]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "12px", overflow: "auto", height: "100%" }}>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px" }}>
        <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px" }}>
          <div style={{ fontSize: "13px", color: "#8b95a7", marginBottom: "6px" }}>Choisir un sample (spider)</div>
          <div style={{ display: "flex", gap: "8px" }}>
            <select value={selectedUid} onChange={(e) => setSelectedUid(e.target.value)} style={selectStyle}>
              <option value="">-- Sélectionner un sample --</option>
              {samples.filter((s) => s.source === "local").length > 0 && (
                <optgroup label="📁 Local">
                  {samples.filter((s) => s.source === "local").map((sample) => (
                    <option key={sample.uid} value={sample.uid}>
                      📁 {sample.dateStr ? `${sample.dateStr} - ` : ""}{sample.phaseType || sample.displayName || sample.baseName}
                    </option>
                  ))}
                </optgroup>
              )}
              {samples.filter((s) => s.source === "cloud").length > 0 && (
                <optgroup label="☁️ Cloud">
                  {samples.filter((s) => s.source === "cloud").map((sample) => (
                    <option key={sample.uid} value={sample.uid}>
                      ☁️ {sample.dateStr ? `${sample.dateStr} - ` : ""}{sample.displayName || sample.baseName}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            <button
              type="button"
              onClick={loadFromSample}
              disabled={!selectedUid || loading}
              style={{ padding: "8px 14px", borderRadius: "6px", border: "1px solid #2a3042", background: !selectedUid || loading ? "#1a1f2e" : "#2f8cff", color: "#e8edf8", cursor: !selectedUid || loading ? "not-allowed" : "pointer" }}
            >
              {loading ? "Chargement..." : "Charger"}
            </button>
          </div>
        </div>

        <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px" }}>
          <div style={{ fontSize: "13px", color: "#8b95a7", marginBottom: "6px" }}>Import manuel</div>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            <button type="button" onClick={() => loadManualCsv("saddle")} style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #2a3042", background: "#1a1f2e", color: "#e8edf8" }}>CSV Selle</button>
            <button type="button" onClick={() => loadManualCsv("rider")} style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #2a3042", background: "#1a1f2e", color: "#e8edf8" }}>CSV Cavalier</button>
            <button type="button" onClick={loadManualVideo} style={{ padding: "8px 10px", borderRadius: "6px", border: "1px solid #2a3042", background: "#1a1f2e", color: "#e8edf8" }}>Vidéo</button>
          </div>
        </div>
      </div>

      <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {STEPS.map((label, idx) => (
          <button
            key={label}
            type="button"
            onClick={() => setActiveStep(idx)}
            style={{
              padding: "8px 10px",
              borderRadius: "6px",
              border: activeStep === idx ? "1px solid #2f8cff" : "1px solid #2a3042",
              background: activeStep === idx ? "#12304f" : "#1a1f2e",
              color: "#e8edf8",
              fontSize: "12px",
              cursor: "pointer",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {activeStep === 0 ? (
        <>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gridTemplateColumns: "repeat(5, minmax(120px, 1fr))", gap: "10px", alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Filtre passe-bande
              <input type="checkbox" checked={filterEnabled} onChange={(e) => setFilterEnabled(e.target.checked)} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              fmin (Hz)
              <input
                type="number"
                min={NATIVE_FMIN_HZ}
                max={NATIVE_FMAX_HZ}
                step="0.01"
                value={freqMin}
                onChange={(e) => setFreqMin(Number(e.target.value))}
                style={selectStyle}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              fmax (Hz)
              <input
                type="number"
                min={NATIVE_FMIN_HZ}
                max={NATIVE_FMAX_HZ}
                step="0.01"
                value={freqMax}
                onChange={(e) => setFreqMax(Number(e.target.value))}
                style={selectStyle}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Axe acc
              <select value={selectedAxis} onChange={(e) => setSelectedAxis(e.target.value)} style={selectStyle}>
                <option value="a">A (magnitude)</option>
                <option value="y">Y</option>
                <option value="z">Z</option>
              </select>
            </label>
            <div style={{ fontSize: "12px", color: "#8b95a7" }}>
              Selle: {saddlePath ? saddlePath.split("/").pop() : "-"}
            </div>
            <div style={{ fontSize: "12px", color: "#8b95a7" }}>
              Cavalier: {riderPath ? riderPath.split("/").pop() : "-"}
            </div>
          </div>

          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", color: "#8b95a7", fontSize: "12px" }}>
            {syncInfo || "Recalage JSON en attente"}
          </div>

          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gap: "10px" }}>
            <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 220px) auto", gap: "8px", alignItems: "end" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
                Fenêtre STUMPY (m)
                <input
                  type="number"
                  min="2"
                  step="1"
                  value={stumpyWindowSize}
                  onChange={(e) => setStumpyWindowSize(Number(e.target.value))}
                  style={selectStyle}
                />
              </label>
              <button
                type="button"
                onClick={runStumpy}
                disabled={!hasStep1Data || stumpyLoading}
                style={{
                  height: "38px",
                  padding: "8px 14px",
                  borderRadius: "6px",
                  border: "1px solid #2a3042",
                  background: !hasStep1Data || stumpyLoading ? "#1a1f2e" : "#2f8cff",
                  color: "#e8edf8",
                  cursor: !hasStep1Data || stumpyLoading ? "not-allowed" : "pointer",
                }}
              >
                {stumpyLoading ? "Analyse STUMPY..." : "Lancer STUMPY (Selle ↔ Cavalier)"}
              </button>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "minmax(120px, 180px) auto", gap: "8px", alignItems: "end" }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
                Phase pour bibliothèque
                <select value={phaseLabelForLibrary} onChange={(e) => setPhaseLabelForLibrary(e.target.value)} style={selectStyle}>
                  <option value="pas">Pas</option>
                  <option value="trot">Trot</option>
                  <option value="galop">Galop</option>
                </select>
              </label>
              <button
                type="button"
                onClick={saveTopMotifsToLibrary}
                disabled={libraryBusy || !stumpyResult}
                style={{
                  height: "38px",
                  padding: "8px 14px",
                  borderRadius: "6px",
                  border: "1px solid #2a3042",
                  background: libraryBusy || !stumpyResult ? "#1a1f2e" : "#2f8cff",
                  color: "#e8edf8",
                  cursor: libraryBusy || !stumpyResult ? "not-allowed" : "pointer",
                }}
              >
                Enregistrer motifs (cloud)
              </button>
            </div>

            {libraryInfo && <div style={{ fontSize: "12px", color: "#8b95a7" }}>{libraryInfo}</div>}

            {!stumpyResult && !stumpyError && (
              <div style={{ fontSize: "12px", color: "#8b95a7" }}>
                Utilise les signaux filtrés `{selectedAxis === "a" ? "A (magnitude)" : `acc${selectedAxis.toUpperCase()}`}` pour une AB-join STUMPY (selle vs cavalier).
              </div>
            )}

            {stumpyResult && (
              <div style={{ fontSize: "12px", color: "#8b95a7", display: "grid", gap: "4px" }}>
                <div>✅ Analyse terminée (Top motifs triés par occurrences sur la selle)</div>
                <div>Fenêtre utilisée: {stumpyResult.windowSize}</div>
                <div>Index motif (selle): {stumpyResult.motifIndex ?? "-"}</div>
                <div>Distance motif: {Number.isFinite(stumpyResult.motifDistance) ? stumpyResult.motifDistance.toFixed(6) : "-"}</div>
                <div>Longueur profile: {stumpyResult.profile?.length ?? 0}</div>
                <div>
                  Distance motif = dissimilarité z-normalisée entre deux sous-séries de longueur m.
                  Plus c'est proche de 0, plus les formes se ressemblent.
                </div>
              </div>
            )}

            {stumpyError && <div style={{ color: "#ef476f", fontSize: "12px" }}>{stumpyError}</div>}

            {topMotifPlots.length > 0 && (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(220px, 1fr))", gap: "10px" }}>
                {topMotifPlots.map((item) => (
                  <div key={`motif-${item.rank}`} style={{ border: "1px solid #2a3042", borderRadius: "6px", padding: "6px" }}>
                    <div style={{ fontSize: "11px", color: "#8b95a7", marginBottom: "4px" }}>
                      Top {item.rank} • occ selle={item.occurrenceCount} • dist={Number.isFinite(item.distance) ? item.distance.toFixed(4) : "-"} • selle@{item.leftStart} • cavalier@{item.rightStart}
                    </div>
                    <Plot
                      data={[
                        {
                          x: item.x,
                          y: item.leftWindow,
                          name: "Selle",
                          type: "scatter",
                          mode: "lines",
                          line: { color: "#2f8cff", width: 2 },
                        },
                        {
                          x: item.x,
                          y: item.rightWindow,
                          name: "Cavalier",
                          type: "scatter",
                          mode: "lines",
                          line: { color: "#f9844a", width: 2 },
                        },
                      ]}
                      layout={{
                        paper_bgcolor: "#0f1419",
                        plot_bgcolor: "#0f1419",
                        font: { color: "#e8edf8", size: 11 },
                        margin: { l: 34, r: 10, t: 8, b: 28 },
                        height: 170,
                        showlegend: false,
                        xaxis: { title: "échantillons", gridcolor: "#2a3042" },
                        yaxis: { gridcolor: "#2a3042" },
                      }}
                      style={{ width: "100%" }}
                      config={{ displaylogo: false, responsive: true, displayModeBar: false }}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {!hasStep1Data && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "14px", color: "#8b95a7" }}>
              Charge un sample (spider) ou importe CSV selle + CSV cavalier pour afficher l’étape 1.
            </div>
          )}

          {hasStep1Data && (
            <>
              <Plot
                data={[
                  {
                    x: saddleData.times.map(toDate),
                    y: selectedAxis === "y" ? saddleData.accY : selectedAxis === "z" ? saddleData.accZ : saddleData.magnitude,
                    name: selectedAxis === "a" ? "Selle A brut" : `Selle acc${selectedAxis.toUpperCase()} brut`,
                    type: "scatter",
                    mode: "lines",
                    line: { color: "#2f8cff" },
                  },
                  { x: saddleData.times.map(toDate), y: filtered.saddleAcc, name: "Selle acc filtré", type: "scatter", mode: "lines", line: { color: "#8ef4af" } },
                  ...motifOverlayTraces.saddleTraces,
                ]}
                layout={{ ...baseLayout, title: `Étape 1A — Selle: ${selectedAxis === "a" ? "A (magnitude)" : `acc${selectedAxis.toUpperCase()}`} brut vs filtré`, yaxis: { title: selectedAxis === "a" ? "A" : `acc${selectedAxis.toUpperCase()}`, gridcolor: "#2a3042" } }}
                style={{ width: "100%" }}
                config={{ displaylogo: false, responsive: true }}
              />

              <Plot
                data={[
                  {
                    x: riderTimesAligned.map(toDate),
                    y: selectedAxis === "y" ? riderData.accY : selectedAxis === "z" ? riderData.accZ : riderData.magnitude,
                    name: selectedAxis === "a" ? "Cavalier A brut" : `Cavalier acc${selectedAxis.toUpperCase()} brut`,
                    type: "scatter",
                    mode: "lines",
                    line: { color: "#ffb84d" },
                  },
                  { x: riderTimesAligned.map(toDate), y: filtered.riderAcc, name: "Cavalier acc filtré", type: "scatter", mode: "lines", line: { color: "#f9844a" } },
                ]}
                layout={{ ...baseLayout, title: `Étape 1B — Cavalier: ${selectedAxis === "a" ? "A (magnitude)" : `acc${selectedAxis.toUpperCase()}`} brut vs filtré (recalé JSON)`, yaxis: { title: selectedAxis === "a" ? "A" : `acc${selectedAxis.toUpperCase()}`, gridcolor: "#2a3042" } }}
                style={{ width: "100%" }}
                config={{ displaylogo: false, responsive: true }}
              />
            </>
          )}

          {videoUrl && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px" }}>
              <div style={{ fontSize: "12px", color: "#8b95a7", marginBottom: "8px" }}>Vidéo: {videoPath.split("/").pop()}</div>
              <video controls src={videoUrl} style={{ width: "100%", maxHeight: "360px", objectFit: "contain", background: "#000" }} />
            </div>
          )}
        </>
      ) : activeStep === 1 ? (
        <>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gridTemplateColumns: "minmax(220px, 320px) auto auto", gap: "8px", alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Filtre phase affichée
              <select value={bandPhaseFilter} onChange={(e) => setBandPhaseFilter(e.target.value)} style={selectStyle}>
                <option value="all">Toutes</option>
                <option value="pas">Pas</option>
                <option value="trot">Trot</option>
                <option value="galop">Galop</option>
              </select>
            </label>

            <button
              type="button"
              onClick={analyzeBandAgainstLibrary}
              disabled={libraryBusy || !hasStep1Data}
              style={{
                height: "38px",
                padding: "8px 14px",
                borderRadius: "6px",
                border: "1px solid #2a3042",
                background: libraryBusy || !hasStep1Data ? "#1a1f2e" : "#2f8cff",
                color: "#e8edf8",
                cursor: libraryBusy || !hasStep1Data ? "not-allowed" : "pointer",
              }}
            >
              {libraryBusy ? "Analyse..." : "Analyser motifs de la bibliothèque"}
            </button>

            <div style={{ fontSize: "12px", color: "#8b95a7" }}>
              Axe {selectedAxis.toUpperCase()} • fmin {freqMin} Hz • fmax {freqMax} Hz
            </div>
          </div>

          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gridTemplateColumns: "minmax(180px, 220px) minmax(120px, 180px) minmax(120px, 180px)", gap: "8px", alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              RMS amplitude gate
              <input type="checkbox" checked={amplitudeGateEnabled} onChange={(e) => setAmplitudeGateEnabled(e.target.checked)} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              RMS ratio min
              <input type="number" min="0.01" step="0.01" value={rmsRatioMin} onChange={(e) => setRmsRatioMin(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              RMS ratio max
              <input type="number" min="0.01" step="0.01" value={rmsRatioMax} onChange={(e) => setRmsRatioMax(Number(e.target.value))} style={selectStyle} />
            </label>
          </div>

          {libraryInfo && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", color: "#8b95a7", fontSize: "12px" }}>
              {libraryInfo}
            </div>
          )}

          {!hasStep1Data && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "14px", color: "#8b95a7" }}>
              Charge d'abord un échantillon (selle/cavalier) pour lancer l'analyse de bande.
            </div>
          )}

          {hasStep1Data && (
            <Plot
              data={[
                {
                  x: saddleData.times.map(toDate),
                  y: filtered.saddleAcc,
                  name: `Selle ${selectedAxis === "a" ? "A" : `acc${selectedAxis.toUpperCase()}`} filtré`,
                  type: "scatter",
                  mode: "lines",
                  line: { color: "#8ef4af" },
                },
                ...bandOverlayTraces,
                ...(highAmplitudeFlagTrace ? [highAmplitudeFlagTrace] : []),
              ]}
              layout={{
                ...baseLayout,
                title: "Étape 2 — Zones reconnues par motifs bibliothèque",
                yaxis: { title: selectedAxis === "a" ? "A" : `acc${selectedAxis.toUpperCase()}`, gridcolor: "#2a3042" },
              }}
              style={{ width: "100%" }}
              config={{ displaylogo: false, responsive: true }}
            />
          )}

          {bandAnalysisResult && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gap: "6px", color: "#8b95a7", fontSize: "12px" }}>
              <div>🏁 Prédiction: <strong>{bandAnalysisResult.predictedLabel}</strong> (confiance {(bandAnalysisResult.confidence * 100).toFixed(1)}%)</div>
              <div>Motifs comparés: {bandAnalysisResult.motifCount}</div>
              <div>Scores — pas: {bandAnalysisResult.scores.pas.toFixed(2)} | trot: {bandAnalysisResult.scores.trot.toFixed(2)} | galop: {bandAnalysisResult.scores.galop.toFixed(2)}</div>
              <div>Occurrences matchées — pas: {bandAnalysisResult.matchedByPhase.pas} | trot: {bandAnalysisResult.matchedByPhase.trot} | galop: {bandAnalysisResult.matchedByPhase.galop}</div>
              <div>Couverture reconnue: {(bandAnalysisResult.coverageRatio * 100).toFixed(1)}% (≈ inconnu {(100 - bandAnalysisResult.coverageRatio * 100).toFixed(1)}%)</div>
              <div>Amplitude gate RMS: {bandAnalysisResult.amplitudeGate?.enabled ? `ON (${bandAnalysisResult.amplitudeGate.min.toFixed(2)}–${bandAnalysisResult.amplitudeGate.max.toFixed(2)})` : "OFF"}</div>
              <div>⚠ Flags amplitude haute vs galop: {bandAnalysisResult.highAmplitudeFlags?.reduce((sum, item) => sum + (item.starts?.length || 0), 0) || 0}</div>
            </div>
          )}

          {bandAnalysisResult?.matchedMotifs?.length > 0 && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gap: "10px" }}>
              <div style={{ fontSize: "12px", color: "#8b95a7" }}>Motifs qui collent à l'échantillon</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(220px, 1fr))", gap: "10px" }}>
                {bandAnalysisResult.matchedMotifs
                  .filter((item) => (bandPhaseFilter === "all" ? true : item.phaseLabel === bandPhaseFilter))
                  .slice(0, 24)
                  .map((item) => (
                    <div key={item.id} style={{ border: "1px solid #2a3042", borderRadius: "6px", padding: "6px" }}>
                      <div style={{ fontSize: "11px", color: "#8b95a7", marginBottom: "4px" }}>
                        {item.phaseLabel.toUpperCase()} • matches={item.matchCount} • d={item.distance.toFixed(3)} • m={item.windowSize}
                      </div>
                      <Plot
                        data={[
                          {
                            x: item.motifVector.map((_, idx) => idx),
                            y: item.motifVector,
                            name: "Motif",
                            type: "scatter",
                            mode: "lines",
                            line: { color: PHASE_COLORS[item.phaseLabel] || "#2f8cff", width: 2 },
                          },
                        ]}
                        layout={{
                          paper_bgcolor: "#0f1419",
                          plot_bgcolor: "#0f1419",
                          font: { color: "#e8edf8", size: 11 },
                          margin: { l: 34, r: 10, t: 8, b: 24 },
                          height: 120,
                          showlegend: false,
                          xaxis: { gridcolor: "#2a3042" },
                          yaxis: { gridcolor: "#2a3042" },
                        }}
                        style={{ width: "100%" }}
                        config={{ displaylogo: false, responsive: true, displayModeBar: false }}
                      />
                    </div>
                  ))}
              </div>
            </div>
          )}
        </>
      ) : activeStep === 2 ? (
        <>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gridTemplateColumns: "repeat(10, minmax(120px, 1fr))", gap: "8px", alignItems: "end" }}>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Algo
              <select value={ruptureAlgo} onChange={(e) => setRuptureAlgo(e.target.value)} style={selectStyle}>
                <option value="pelt">PELT</option>
                <option value="binseg">BinSeg</option>
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Modèle
              <select value={ruptureModel} onChange={(e) => setRuptureModel(e.target.value)} style={selectStyle}>
                <option value="l2">l2</option>
                <option value="l1">l1</option>
                <option value="rbf">rbf (lent)</option>
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Pénalité
              <input type="number" min="0.1" step="0.1" value={rupturePenalty} onChange={(e) => setRupturePenalty(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Nb ruptures
              <input type="number" min="1" step="1" value={ruptureNumBreaks} onChange={(e) => setRuptureNumBreaks(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              minSize
              <input type="number" min="2" step="1" value={ruptureMinSize} onChange={(e) => setRuptureMinSize(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              jump
              <input type="number" min="1" step="1" value={ruptureJump} onChange={(e) => setRuptureJump(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Enveloppe
              <select value={ruptureEnvelopeMode} onChange={(e) => setRuptureEnvelopeMode(e.target.value)} style={selectStyle}>
                <option value="rms">RMS</option>
                <option value="abs">|x| lissé</option>
                <option value="x2">x² lissé</option>
              </select>
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Lissage (pts)
              <input type="number" min="1" step="2" value={ruptureSmoothWindow} onChange={(e) => setRuptureSmoothWindow(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Gap min (s)
              <input type="number" min="0" step="0.05" value={ruptureMinGapSec} onChange={(e) => setRuptureMinGapSec(Number(e.target.value))} style={selectStyle} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "12px", color: "#8b95a7" }}>
              Mode rapide
              <input type="checkbox" checked={ruptureFastMode} onChange={(e) => setRuptureFastMode(e.target.checked)} />
            </label>
          </div>

          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "flex", gap: "10px", alignItems: "center" }}>
            <button
              type="button"
              onClick={runRuptureAnalysis}
              disabled={!hasStep1Data || ruptureLoading}
              style={{
                height: "38px",
                padding: "8px 14px",
                borderRadius: "6px",
                border: "1px solid #2a3042",
                background: !hasStep1Data || ruptureLoading ? "#1a1f2e" : "#2f8cff",
                color: "#e8edf8",
                cursor: !hasStep1Data || ruptureLoading ? "not-allowed" : "pointer",
              }}
            >
              {ruptureLoading ? "Analyse rupture..." : "Lancer évaluation rupture"}
            </button>
            <div style={{ fontSize: "12px", color: "#8b95a7" }}>
              Axe {selectedAxis.toUpperCase()} • enveloppe {ruptureEnvelopeMode.toUpperCase()}
            </div>
            <button
              type="button"
              onClick={analyzeRuptureSubPhases}
              disabled={!hasStep1Data || !ruptureResult || rupturePhaseBusy}
              style={{
                height: "38px",
                padding: "8px 14px",
                borderRadius: "6px",
                border: "1px solid #2a3042",
                background: !hasStep1Data || !ruptureResult || rupturePhaseBusy ? "#1a1f2e" : "#2f8cff",
                color: "#e8edf8",
                cursor: !hasStep1Data || !ruptureResult || rupturePhaseBusy ? "not-allowed" : "pointer",
              }}
            >
              {rupturePhaseBusy ? "Classement sous-phases..." : "Classer sous-phases (pas/trot/galop)"}
            </button>
          </div>

          {rupturePhaseInfo && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", color: "#8b95a7", fontSize: "12px" }}>
              {rupturePhaseInfo}
            </div>
          )}

          {ruptureModel === "rbf" && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", color: "#ffd166", fontSize: "12px" }}>
              Modèle rbf = plus précis sur des variations non linéaires, mais nettement plus lent. Un jump minimal de 5 est appliqué automatiquement.
            </div>
          )}

          {ruptureError && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", color: "#ef476f", fontSize: "12px" }}>
              {ruptureError}
            </div>
          )}

          {!hasStep1Data && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "14px", color: "#8b95a7" }}>
              Charge d'abord un échantillon pour lancer l'évaluation rupture.
            </div>
          )}

          {hasStep1Data && (
            <Plot
              data={[
                {
                  x: saddleData.times.map(toDate),
                  y: ruptureInputSignal,
                  name: `Enveloppe ${ruptureEnvelopeMode.toUpperCase()} (${selectedAxis === "a" ? "A" : `acc${selectedAxis.toUpperCase()}`})`,
                  type: "scatter",
                  mode: "lines",
                  line: { color: "#8ef4af" },
                },
                ...rupturePhaseOverlayTraces,
                ...(ruptureBreakTrace ? [ruptureBreakTrace] : []),
              ]}
              layout={{
                ...baseLayout,
                title: "Étape 3 — Évaluation rupture (changepoints)",
                yaxis: { title: `Enveloppe ${ruptureEnvelopeMode.toUpperCase()}`, gridcolor: "#2a3042" },
              }}
              style={{ width: "100%" }}
              config={{ displaylogo: false, responsive: true }}
            />
          )}

          {rupturePhaseResult?.segments?.length > 0 && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gap: "8px", color: "#8b95a7", fontSize: "12px" }}>
              <div>
                Sous-phases classées: {rupturePhaseResult.segments.length} • pas {rupturePhaseResult.counts?.pas || 0} • trot {rupturePhaseResult.counts?.trot || 0} • galop {rupturePhaseResult.counts?.galop || 0} • inconnu {rupturePhaseResult.counts?.inconnu || 0}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(240px, 1fr))", gap: "8px" }}>
                {rupturePhaseResult.segments.map((segment) => (
                  <div key={`subphase-${segment.id}`} style={{ border: "1px solid #2a3042", borderRadius: "6px", padding: "8px" }}>
                    <div>
                      #{segment.id} • {segment.predictedLabel.toUpperCase()} • conf {(segment.confidence * 100).toFixed(1)}%
                    </div>
                    <div>
                      t={segment.startTimeSec.toFixed(2)}s → {segment.endTimeSec.toFixed(2)}s • n={segment.length}
                    </div>
                    <div>
                      scores: pas {segment.scores.pas.toFixed(2)} • trot {segment.scores.trot.toFixed(2)} • galop {segment.scores.galop.toFixed(2)}
                    </div>
                    <div>
                      couverture {(segment.coverageRatio * 100).toFixed(1)}% • motifs matchés {segment.matchedCount}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {ruptureResult && (
            <div style={{ background: "#0f1419", borderRadius: "8px", padding: "12px", display: "grid", gap: "6px", color: "#8b95a7", fontSize: "12px" }}>
              <div>Algo: {ruptureResult.algo} • Modèle: {ruptureResult.model}</div>
              {ruptureResult.algo === "binseg" && (
                <div>Mode BinSeg: {ruptureResult.binsegMode === "pen" ? "penalty" : "nb ruptures"}</div>
              )}
              <div>Ruptures détectées: {ruptureResult.breakpointsWithoutEnd?.length || 0}</div>
              <div>Ruptures brutes: {ruptureResult.rawBreakpointsCount || ruptureResult.breakpointsWithoutEnd?.length || 0}</div>
              <div>Assist proche zéro: {ruptureResult.assistLowEnergy ? `ON (+${ruptureResult.assistBreakpointsCount || 0})` : "OFF"}</div>
              {ruptureResult.maxBreaks && ruptureResult.algo === "binseg" && (
                <div>Max théorique (binseg): {ruptureResult.maxBreaks}</div>
              )}
              <div>Breakpoints: {(ruptureResult.breakpointsWithoutEnd || []).join(", ") || "aucun"}</div>
              <div>Segments: {(ruptureResult.segments || []).length}</div>
              <div>Signal: enveloppe {ruptureResult.envelopeMode?.toUpperCase?.() || ruptureEnvelopeMode.toUpperCase()}</div>
              <div>Enveloppe (lissage): {ruptureResult.requestedSmoothWindow}→{ruptureResult.effectiveSmoothWindow} pts • Gap min: {ruptureResult.requestedMinGapSec.toFixed(2)}s ({ruptureResult.effectiveMinGap} pts)</div>
              {ruptureResult.fastMode && ruptureResult.downsampleStride > 1 && (
                <div>
                  Analyse accélérée: 1 point / {ruptureResult.downsampleStride} (signal {ruptureResult.sourceSignalLength} → {ruptureResult.analyzedSignalLength}) • minSize {ruptureResult.requestedMinSize}→{ruptureResult.effectiveMinSize} • jump {ruptureResult.requestedJump}→{ruptureResult.effectiveJump}
                </div>
              )}
              {!ruptureResult.fastMode && (
                <div>Mode précision: sans sous-échantillonnage.</div>
              )}
            </div>
          )}
        </>
      ) : (
        <div style={{ background: "#0f1419", borderRadius: "8px", padding: "14px", color: "#8b95a7" }}>
          {STEPS[activeStep]} — contenu à implémenter.
        </div>
      )}

      {error && <div style={{ color: "#ef476f", fontSize: "13px" }}>{error}</div>}
    </div>
  );
}
