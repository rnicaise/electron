import { useState, useEffect, useRef, useMemo } from "react";
import Plot from "react-plotly.js";
import Plotly from "plotly.js-dist-min";
import Papa from "papaparse";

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
  const normalizedFields = fields.map((field) => ({
    raw: field,
    norm: normalizeFieldKey(field),
  }));
  const normalizedCandidates = candidates.map((key) => normalizeFieldKey(key));
  const match = normalizedFields.find((field) =>
    normalizedCandidates.includes(field.norm),
  );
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


const mean = (values) => {
  if (!values?.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const stdDev = (values, meanValue = null) => {
  if (!values?.length) return null;
  const avg = meanValue ?? mean(values);
  if (!Number.isFinite(avg)) return null;
  const variance = values.reduce((sum, value) => sum + (value - avg) ** 2, 0) / values.length;
  return Math.sqrt(variance);
};

const estimateSampleRate = (times) => {
  if (!Array.isArray(times) || times.length < 2) return null;
  const deltas = [];
  for (let i = 1; i < times.length; i += 1) {
    const dt = times[i] - times[i - 1];
    if (Number.isFinite(dt) && dt > 0) deltas.push(dt);
  }
  if (!deltas.length) return null;
  deltas.sort((a, b) => a - b);
  const mid = Math.floor(deltas.length / 2);
  const median = deltas.length % 2 === 0 ? (deltas[mid - 1] + deltas[mid]) / 2 : deltas[mid];
  if (!Number.isFinite(median) || median <= 0) return null;
  return 1 / median;
};

const resampleSeries = (times, values, maxPoints = 512) => {
  if (!Array.isArray(times) || !Array.isArray(values) || times.length !== values.length) {
    return null;
  }
  if (times.length <= maxPoints) {
    return { times, values };
  }
  const step = Math.ceil(times.length / maxPoints);
  const resTimes = [];
  const resValues = [];
  for (let i = 0; i < times.length; i += step) {
    resTimes.push(times[i]);
    resValues.push(values[i]);
  }
  return { times: resTimes, values: resValues };
};

const detectPeaks = (times, values, minDistanceSeconds = 0.2) => {
  if (!values?.length || values.length < 3) return [];
  const avg = mean(values) ?? 0;
  const sigma = stdDev(values, avg) ?? 0;
  const threshold = avg + 0.5 * sigma;
  const peaks = [];
  let lastPeakTime = -Infinity;
  for (let i = 1; i < values.length - 1; i += 1) {
    const prev = values[i - 1];
    const curr = values[i];
    const next = values[i + 1];
    if (curr > prev && curr >= next && curr >= threshold) {
      const t = times[i];
      if (t - lastPeakTime >= minDistanceSeconds) {
        peaks.push({ index: i, time: t, value: curr });
        lastPeakTime = t;
      }
    }
  }
  return peaks;
};

const computeAutocorrPeak = (values, sampleRate) => {
  if (!values?.length || values.length < 8 || !Number.isFinite(sampleRate)) return null;
  const avg = mean(values) ?? 0;
  const centered = values.map((value) => value - avg);
  const variance = centered.reduce((sum, value) => sum + value * value, 0);
  if (!Number.isFinite(variance) || variance === 0) return null;
  const maxLag = Math.min(Math.floor(values.length / 2), Math.floor(sampleRate * 3));
  const minLag = Math.max(1, Math.floor(sampleRate * 0.2));
  let bestLag = null;
  let bestValue = -Infinity;
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let numerator = 0;
    for (let i = 0; i < centered.length - lag; i += 1) {
      numerator += centered[i] * centered[i + lag];
    }
    const corr = numerator / variance;
    if (corr > bestValue) {
      bestValue = corr;
      bestLag = lag;
    }
  }
  if (!Number.isFinite(bestValue) || bestLag === null) return null;
  return { lagSeconds: bestLag / sampleRate, value: bestValue };
};

const computePsd = (values, sampleRate) => {
  if (!values?.length || !Number.isFinite(sampleRate) || sampleRate <= 0) return null;
  const N = values.length;
  if (N < 8) return null;
  const freqs = [];
  const power = [];
  for (let k = 1; k <= Math.floor(N / 2); k += 1) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < N; n += 1) {
      const angle = (2 * Math.PI * k * n) / N;
      re += values[n] * Math.cos(angle);
      im -= values[n] * Math.sin(angle);
    }
    const p = (re * re + im * im) / N;
    freqs.push((k * sampleRate) / N);
    power.push(p);
  }
  if (!power.length) return null;
  let maxIdx = 0;
  for (let i = 1; i < power.length; i += 1) {
    if (power[i] > power[maxIdx]) maxIdx = i;
  }
  return {
    freqs,
    power,
    dominantFreq: freqs[maxIdx],
    dominantPower: power[maxIdx],
  };
};

const computeSpectralEntropy = (power) => {
  if (!power?.length) return null;
  const total = power.reduce((sum, val) => sum + val, 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  const normalized = power.map((val) => val / total);
  const entropy = -normalized.reduce((sum, p) => sum + (p > 0 ? p * Math.log(p) : 0), 0);
  return entropy / Math.log(normalized.length);
};

const percentile = (values, p) => {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lower = Math.floor(idx);
  const upper = Math.ceil(idx);
  if (lower === upper) return sorted[lower];
  const weight = idx - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
};

const rms = (values) => {
  if (!values?.length) return null;
  const sumSquares = values.reduce((sum, v) => sum + v * v, 0);
  return Math.sqrt(sumSquares / values.length);
};

const filterFinite = (values) => values.filter((v) => Number.isFinite(v));

const sliceWindow = (times, values, start, end, startIdxRef, endIdxRef) => {
  while (startIdxRef.current < times.length && times[startIdxRef.current] < start) {
    startIdxRef.current += 1;
  }
  if (endIdxRef.current < startIdxRef.current) endIdxRef.current = startIdxRef.current;
  while (endIdxRef.current < times.length && times[endIdxRef.current] < end) {
    endIdxRef.current += 1;
  }
  return filterFinite(values.slice(startIdxRef.current, endIdxRef.current));
};

const computeWindowedStats = (series, windowSeconds, stepSeconds, range) => {
  if (!series?.times?.length || !series?.gyroMagnitude?.length) return [];
  const times = series.times;
  const values = series.gyroMagnitude;
  const totalDuration = times[times.length - 1];
  if (!Number.isFinite(totalDuration)) return [];

  const startBound = range?.start ?? 0;
  const endBound = range?.end ?? totalDuration;
  const maxStart = Math.min(endBound - windowSeconds, totalDuration - windowSeconds);
  if (maxStart <= startBound) return [];

  const results = [];
  const startIdxRef = { current: 0 };
  const endIdxRef = { current: 0 };

  for (let start = startBound; start <= maxStart; start += stepSeconds) {
    const end = start + windowSeconds;
    const slice = sliceWindow(times, values, start, end, startIdxRef, endIdxRef);
    if (!slice.length) continue;
    const p50 = percentile(slice, 0.5);
    const p90 = percentile(slice, 0.9);
    const p99 = percentile(slice, 0.99);
    const rmsValue = rms(slice);
    const maxValue = Math.max(...slice);
    const crest = rmsValue && rmsValue > 0 ? maxValue / rmsValue : null;
    results.push({
      start,
      end,
      center: start + windowSeconds / 2,
      p50,
      p90,
      p99,
      rms: rmsValue,
      crest,
    });
  }

  return results;
};

const interpolateAt = (times, values, target) => {
  if (!times?.length || !values?.length) return null;
  if (target < times[0] || target > times[times.length - 1]) return null;
  let left = 0;
  let right = times.length - 1;
  while (right - left > 1) {
    const mid = Math.floor((left + right) / 2);
    if (times[mid] <= target) left = mid;
    else right = mid;
  }
  const t0 = times[left];
  const t1 = times[right];
  const v0 = values[left];
  const v1 = values[right];
  const alpha = t1 > t0 ? (target - t0) / (t1 - t0) : 0;
  return v0 + alpha * (v1 - v0);
};

const sampleUniform = (series, start, end, targetRate = 100) => {
  if (!series?.times?.length || !series?.gyroMagnitude?.length) return null;
  const dt = 1 / targetRate;
  const samples = [];
  for (let t = start; t < end; t += dt) {
    const v = interpolateAt(series.times, series.gyroMagnitude, t);
    if (!Number.isFinite(v)) return null;
    samples.push(v);
  }
  return samples;
};

const computeSlidingCorrelation = (
  saddle,
  rider,
  windowSeconds,
  stepSeconds,
  lagSamples = 15,
  range,
) => {
  if (!saddle || !rider) return [];
  const seriesStart = Math.max(saddle.times[0], rider.times[0]);
  const seriesEnd = Math.min(
    saddle.times[saddle.times.length - 1],
    rider.times[rider.times.length - 1],
  );
  const startBound = Math.max(seriesStart, range?.start ?? seriesStart);
  const endBound = Math.min(seriesEnd, range?.end ?? seriesEnd);
  const maxStart = endBound - windowSeconds;
  if (maxStart <= startBound) return [];
  const results = [];
  const rate = 100;

  for (let start = startBound; start <= maxStart; start += stepSeconds) {
    const end = start + windowSeconds;
    const saddleSamples = sampleUniform(saddle, start, end, rate);
    const riderSamples = sampleUniform(rider, start, end, rate);
    if (!saddleSamples || !riderSamples) continue;
    const meanS = mean(saddleSamples) ?? 0;
    const meanR = mean(riderSamples) ?? 0;
    const centeredS = saddleSamples.map((v) => v - meanS);
    const centeredR = riderSamples.map((v) => v - meanR);
    const denomS = Math.sqrt(centeredS.reduce((sum, v) => sum + v * v, 0));
    const denomR = Math.sqrt(centeredR.reduce((sum, v) => sum + v * v, 0));
    if (denomS === 0 || denomR === 0) continue;

    let bestCorr = -Infinity;
    let bestLag = 0;
    for (let lag = -lagSamples; lag <= lagSamples; lag += 1) {
      let sum = 0;
      let count = 0;
      for (let i = 0; i < centeredS.length; i += 1) {
        const j = i + lag;
        if (j < 0 || j >= centeredR.length) continue;
        sum += centeredS[i] * centeredR[j];
        count += 1;
      }
      if (count === 0) continue;
      const corr = sum / (denomS * denomR);
      if (corr > bestCorr) {
        bestCorr = corr;
        bestLag = lag;
      }
    }

    results.push({
      center: start + windowSeconds / 2,
      corr: bestCorr,
      lagMs: (bestLag / rate) * 1000,
    });
  }

  return results;
};

const computeBandpowerFeatures = (series, windowSeconds, stepSeconds, range) => {
  if (!series?.times?.length || !series?.gyroMagnitude?.length) return [];
  const sampleRate = estimateSampleRate(series.times);
  if (!Number.isFinite(sampleRate)) return [];
  const totalDuration = series.times[series.times.length - 1];
  const startBound = range?.start ?? 0;
  const endBound = range?.end ?? totalDuration;
  const maxStart = Math.min(endBound - windowSeconds, totalDuration - windowSeconds);
  if (maxStart <= startBound) return [];

  const results = [];
  const startIdxRef = { current: 0 };
  const endIdxRef = { current: 0 };

  for (let start = startBound; start <= maxStart; start += stepSeconds) {
    const end = start + windowSeconds;
    const slice = sliceWindow(series.times, series.gyroMagnitude, start, end, startIdxRef, endIdxRef);
    if (slice.length < 8) continue;
    const psd = computePsd(slice, sampleRate);
    if (!psd?.freqs?.length || !psd?.power?.length) continue;

    let eLF = 0;
    let eMF = 0;
    let eHF = 0;
    for (let i = 0; i < psd.freqs.length; i += 1) {
      const f = psd.freqs[i];
      const p = psd.power[i];
      if (f >= 0.5 && f < 3) eLF += p;
      else if (f >= 3 && f < 8) eMF += p;
      else if (f >= 8 && f <= 20) eHF += p;
    }
    const hfRatio = (eLF + eMF) > 0 ? eHF / (eLF + eMF) : null;
    const entropy = computeSpectralEntropy(psd.power);
    results.push({
      center: start + windowSeconds / 2,
      hfRatio,
      entropy,
    });
  }

  return results;
};


const buildUniformGrid = (times, values, targetRate) => {
  if (!times?.length || !values?.length || times.length !== values.length) return null;
  const t0 = times[0];
  const t1 = times[times.length - 1];
  if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 <= t0) return null;
  const dt = 1 / targetRate;
  const total = Math.floor((t1 - t0) / dt);
  const gridTimes = [];
  const gridValues = [];
  let idx = 0;
  for (let i = 0; i <= total; i += 1) {
    const t = t0 + i * dt;
    while (idx < times.length - 1 && times[idx + 1] < t) idx += 1;
    const tLeft = times[idx];
    const tRight = times[idx + 1] ?? tLeft;
    const vLeft = values[idx];
    const vRight = values[idx + 1] ?? vLeft;
    const alpha = tRight > tLeft ? (t - tLeft) / (tRight - tLeft) : 0;
    gridTimes.push(t);
    gridValues.push(vLeft + alpha * (vRight - vLeft));
  }
  return { times: gridTimes, values: gridValues, dt };
};

const computeCrossCorrelation = (seriesA, seriesB, maxLagSeconds = 0.5) => {
  if (!seriesA || !seriesB) return null;
  const rateA = estimateSampleRate(seriesA.times);
  const rateB = estimateSampleRate(seriesB.times);
  if (!Number.isFinite(rateA) || !Number.isFinite(rateB)) return null;
  const targetRate = Math.min(rateA, rateB, 200);
  const gridA = buildUniformGrid(seriesA.times, seriesA.accMagnitude, targetRate);
  const gridB = buildUniformGrid(seriesB.times, seriesB.accMagnitude, targetRate);
  if (!gridA || !gridB) return null;
  const len = Math.min(gridA.values.length, gridB.values.length);
  if (len < 8) return null;
  const a = gridA.values.slice(0, len);
  const b = gridB.values.slice(0, len);
  const meanA = mean(a) ?? 0;
  const meanB = mean(b) ?? 0;
  const centeredA = a.map((value) => value - meanA);
  const centeredB = b.map((value) => value - meanB);
  const denomA = Math.sqrt(centeredA.reduce((sum, value) => sum + value * value, 0));
  const denomB = Math.sqrt(centeredB.reduce((sum, value) => sum + value * value, 0));
  if (!Number.isFinite(denomA) || !Number.isFinite(denomB) || denomA === 0 || denomB === 0) return null;
  const maxLag = Math.min(Math.floor(maxLagSeconds * targetRate), len - 1);
  let bestCorr = -Infinity;
  let bestLag = 0;
  for (let lag = -maxLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    for (let i = 0; i < len; i += 1) {
      const j = i + lag;
      if (j < 0 || j >= len) continue;
      sum += centeredA[i] * centeredB[j];
    }
    const corr = sum / (denomA * denomB);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  return {
    corr: bestCorr,
    lagMs: (bestLag / targetRate) * 1000,
  };
};

const computeWindowAnalysis = (series, windowSeconds = 2, stepSeconds = 1) => {
  if (!series?.times?.length || !series?.accMagnitude?.length) return null;
  const sampleRate = estimateSampleRate(series.times);
  if (!Number.isFinite(sampleRate)) return null;
  const totalDuration = series.times[series.times.length - 1];
  if (!Number.isFinite(totalDuration) || totalDuration <= 0) return null;
  const windows = [];
  const dominantSeries = [];
  const spectrogram = [];
  const spectrogramTimes = [];
  let spectrogramFreqs = null;

  for (let start = 0; start + windowSeconds <= totalDuration; start += stepSeconds) {
    const end = start + windowSeconds;
    const indices = series.times.reduce((acc, t, idx) => {
      if (t >= start && t < end) acc.push(idx);
      return acc;
    }, []);
    if (indices.length < 8) continue;
    const sliceTimes = indices.map((idx) => series.times[idx]);
    const sliceValues = indices.map((idx) => series.accMagnitude[idx]);
    const resampled = resampleSeries(sliceTimes, sliceValues, 512) || { times: sliceTimes, values: sliceValues };
    const peaks = detectPeaks(resampled.times, resampled.values, 0.2);
    const intervals = [];
    for (let i = 1; i < peaks.length; i += 1) {
      intervals.push(peaks[i].time - peaks[i - 1].time);
    }
    const meanDt = mean(intervals);
    const stdDt = stdDev(intervals, meanDt);
    const cv = Number.isFinite(meanDt) && meanDt > 0 ? stdDt / meanDt : null;
    const autocorr = computeAutocorrPeak(resampled.values, sampleRate);
    const psd = computePsd(resampled.values, sampleRate);
    const entropy = psd ? computeSpectralEntropy(psd.power) : null;

    if (psd) {
      dominantSeries.push(psd.dominantFreq);
      spectrogram.push(psd.power.map((val) => Math.log10(val + 1e-6)));
      spectrogramTimes.push(start + windowSeconds / 2);
      if (!spectrogramFreqs) spectrogramFreqs = psd.freqs;
    }

    windows.push({
      start,
      end,
      meanDt,
      stdDt,
      cv,
      autocorrLag: autocorr?.lagSeconds ?? null,
      autocorrValue: autocorr?.value ?? null,
      dominantFreq: psd?.dominantFreq ?? null,
      dominantPower: psd?.dominantPower ?? null,
      spectralEntropy: entropy,
    });
  }

  const dominantMean = mean(dominantSeries);
  const dominantVar = stdDev(dominantSeries, dominantMean);

  return {
    windows,
    dominantVar,
    spectrogram: spectrogram.length ? { times: spectrogramTimes, freqs: spectrogramFreqs, power: spectrogram } : null,
  };
};

export default function SampleComparison() {
  const [samples, setSamples] = useState([]);
  const [leftSample, setLeftSample] = useState(null);
  const [rightSample, setRightSample] = useState(null);
  const [leftData, setLeftData] = useState(null);
  const [rightData, setRightData] = useState(null);
  const [leftVideoUrl, setLeftVideoUrl] = useState(null);
  const [rightVideoUrl, setRightVideoUrl] = useState(null);
  const [zoomStart, setZoomStart] = useState("");
  const [zoomEnd, setZoomEnd] = useState("");

  const leftVideoRef = useRef(null);
  const rightVideoRef = useRef(null);

  // Charger la liste des samples au montage du composant (local + cloud)
  useEffect(() => {
    async function loadSamples() {
      try {
        // Samples locaux
        const localList = await window.electronAPI.listSamples();
        const localSamples = localList
          .filter(s => s.csvSaddleFile || s.csvRiderFile)
          .map(s => ({ ...s, source: "local", uid: `local_${s.baseName}` }));

        // Samples cloud
        let cloudSamples = [];
        try {
          const cloudResult = await window.electronAPI.cloudListSamples();
          if (cloudResult.success && cloudResult.samples) {
            cloudSamples = cloudResult.samples.map(s => ({
              baseName: s.id,
              displayName: s.name,
              phaseType: null,
              startTime: null,
              endTime: null,
              dateStr: s.uploaded_at ? new Date(s.uploaded_at).toLocaleString("fr-FR") : "",
              csvSaddleFile: s.has_saddle ? "cloud" : null,
              csvRiderFile: s.has_rider ? "cloud" : null,
              videoFile: s.has_video ? "cloud" : null,
              source: "cloud",
              uid: `cloud_${s.id}`,
              cloudId: s.id,
            }));
          }
        } catch (e) {
          console.warn("Cloud samples unavailable:", e.message);
        }

        setSamples([...localSamples, ...cloudSamples]);
      } catch (error) {
        console.error("Erreur lors du chargement des samples:", error);
      }
    }
    loadSamples();
  }, []);

  // Parser les données CSV
  const parseCsvData = (rows, fields = []) => {
    const timestampMsKey = resolveKey(fields, [
      "timestamp_ms",
      "timestamp(ms)",
      "timestamp[ms]",
      "ts_ms",
      "time_ms",
    ]);
    const timestampKey = resolveKey(fields, ["timestamp"]);
    const timestampSKey = resolveKey(fields, [
      "timestamp_s",
      "timestamp(s)",
      "timestamp[sec]",
      "time_s",
      "time(s)",
      "time_sec",
      "elapsed_time",
      "elapsedtime",
      "seconds",
      "sec",
      "s",
      "time",
      "t",
    ]);
    const dateKey = resolveKey(fields, ["dd/mm/yyyy", "date"]);
    const timeKey = resolveKey(fields, ["hh:mm:ss.ms", "time"]);

    const accXKey = resolveKey(fields, [
      "acc_x_mg",
      "IMU accX[mg]",
      "accX[mg]",
      "accx",
      "acc_x",
      "accxmg",
      "accx(g)",
      "accx[g]",
      "ax",
    ]);
    const accYKey = resolveKey(fields, [
      "acc_y_mg",
      "IMU accY[mg]",
      "accY[mg]",
      "accy",
      "acc_y",
      "accymg",
      "accy(g)",
      "accy[g]",
      "ay",
    ]);
    const accZKey = resolveKey(fields, [
      "acc_z_mg",
      "accZ[mg]",
      "accz",
      "acc_z",
      "acczmg",
      "accz(g)",
      "accz[g]",
      "az",
    ]);

    const gyroXKey = resolveKey(fields, [
      "gyro_x_mdps",
      "gyroX[mdps]",
      "gyrox",
      "gyro_x",
      "gyroxmdps",
      "gyrox(dps)",
      "gyrox[dps]",
      "gx",
    ]);
    const gyroYKey = resolveKey(fields, [
      "gyro_y_mdps",
      "gyroY[mdps]",
      "gyroy",
      "gyro_y",
      "gyroymdps",
      "gyroy(dps)",
      "gyroy[dps]",
      "gy",
    ]);
    const gyroZKey = resolveKey(fields, [
      "gyro_z_mdps",
      "gyroZ[mdps]",
      "gyroz",
      "gyro_z",
      "gyrozmdps",
      "gyroz(dps)",
      "gyroz[dps]",
      "gz",
    ]);

    const dataPoints = [];

    rows.forEach((row) => {
      let timeMs = null;

      if (timestampMsKey) {
        const ts = toNumber(row[timestampMsKey]);
        if (ts !== null) timeMs = ts;
      }

      if (timeMs === null && timestampKey) {
        const ts = toNumber(row[timestampKey]);
        if (ts !== null) {
          if (ts >= 1e10) timeMs = ts;
          else if (ts >= 1e9) timeMs = ts * 1000;
          else timeMs = ts * 1000;
        }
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
          if (!Number.isNaN(dt.getTime())) timeMs = dt.getTime();
        }
      }

      if (timeMs === null && timeKey && !dateKey) {
        timeMs = parseTimeToMs(row[timeKey]);
      }

      if (timeMs === null) return;

      dataPoints.push({
        timeMs,
        accX: accXKey ? toNumber(row[accXKey]) : null,
        accY: accYKey ? toNumber(row[accYKey]) : null,
        accZ: accZKey ? toNumber(row[accZKey]) : null,
        gyroX: gyroXKey ? toNumber(row[gyroXKey]) : null,
        gyroY: gyroYKey ? toNumber(row[gyroYKey]) : null,
        gyroZ: gyroZKey ? toNumber(row[gyroZKey]) : null,
      });
    });

    if (!dataPoints.length) return null;

    dataPoints.sort((a, b) => a.timeMs - b.timeMs);
    const rawTimesMs = dataPoints.map((d) => d.timeMs);
    const t0 = rawTimesMs[0];
    const times = rawTimesMs.map((t) => (t - t0) / 1000);

    const accX = dataPoints.map((d) => d.accX ?? 0);
    const accY = dataPoints.map((d) => d.accY ?? 0);
    const accZ = dataPoints.map((d) => d.accZ ?? 0);
    const gyroX = dataPoints.map((d) => d.gyroX ?? 0);
    const gyroY = dataPoints.map((d) => d.gyroY ?? 0);
    const gyroZ = dataPoints.map((d) => d.gyroZ ?? 0);

    const accMagnitude = accX.map((ax, i) => Math.sqrt(ax ** 2 + accY[i] ** 2 + accZ[i] ** 2));
    const gyroMagnitude = gyroX.map((gx, i) => Math.sqrt(gx ** 2 + gyroY[i] ** 2 + gyroZ[i] ** 2));

    return { times, accX, accY, accZ, gyroX, gyroY, gyroZ, accMagnitude, gyroMagnitude };
  };

  // Charger les données d'un sample (local ou cloud)
  const loadSampleData = async (sample) => {
    if (!sample) return null;
    const data = { saddle: null, rider: null, video: null };

    if (sample.source === "cloud") {
      // Télécharger depuis le cloud
      const result = await window.electronAPI.cloudDownloadSample({ sampleId: sample.cloudId });
      if (!result.success) {
        console.error("Cloud download failed:", result.error);
        return null;
      }

      if (result.csvSaddlePath) {
        const csvText = await window.electronAPI.readFile(result.csvSaddlePath);
        const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
        data.saddle = parseCsvData(parsed.data, parsed.meta.fields || []);
      }
      if (result.csvRiderPath) {
        const csvText = await window.electronAPI.readFile(result.csvRiderPath);
        const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
        data.rider = parseCsvData(parsed.data, parsed.meta.fields || []);
      }
      if (result.videoPath) {
        data.video = await window.electronAPI.toMediaUrl(result.videoPath);
      }
    } else {
      // Local
      if (sample.csvSaddleFile) {
        const csvText = await window.electronAPI.readFile(sample.csvSaddleFile);
        const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
        data.saddle = parseCsvData(parsed.data, parsed.meta.fields || []);
      }

      if (sample.csvRiderFile) {
        const csvText = await window.electronAPI.readFile(sample.csvRiderFile);
        const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
        data.rider = parseCsvData(parsed.data, parsed.meta.fields || []);
      }

      if (sample.videoFile) {
        data.video = await window.electronAPI.toMediaUrl(sample.videoFile);
      }
    }

    return data;
  };

  const handleLeftSampleChange = async (e) => {
    const uid = e.target.value;
    const sample = samples.find(s => s.uid === uid);
    setLeftSample(sample);
    if (sample) {
      const data = await loadSampleData(sample);
      setLeftData(data);
      setLeftVideoUrl(data?.video || null);
    } else {
      setLeftData(null);
      setLeftVideoUrl(null);
    }
  };

  const handleRightSampleChange = async (e) => {
    const uid = e.target.value;
    const sample = samples.find(s => s.uid === uid);
    setRightSample(sample);
    if (sample) {
      const data = await loadSampleData(sample);
      setRightData(data);
      setRightVideoUrl(data?.video || null);
    } else {
      setRightData(null);
      setRightVideoUrl(null);
    }
  };

  const handleTimeUpdate = () => {};
  const handlePlay = () => {};
  const handlePause = () => {};

  const windowSeconds = 0.5;
  const stepSeconds = 0.1;
  const lagSamples = 15;

  const zoomRange = useMemo(() => {
    const start = Number(zoomStart);
    const end = Number(zoomEnd);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (end <= start) return null;
    return { start, end };
  }, [zoomStart, zoomEnd]);

  // Convertir les secondes en dates pour l'affichage mm:ss
  const secondsToDate = (seconds) => new Date(seconds * 1000);

  const createMagnitudePlotData = (saddleData, riderData) => {
    const traces = [];
    if (saddleData?.times?.length) {
      traces.push({
        x: saddleData.times.map(secondsToDate),
        y: saddleData.gyroMagnitude,
        name: "Selle |ω|",
        mode: "lines",
        line: { color: "#2f8cff", width: 1.5 },
      });
    }
    if (riderData?.times?.length) {
      traces.push({
        x: riderData.times.map(secondsToDate),
        y: riderData.gyroMagnitude,
        name: "Cavalier |ω|",
        mode: "lines",
        line: { color: "#ffb84d", width: 1.5 },
      });
    }
    return traces;
  };

  const buildRatioSeries = (saddleStats, riderStats) => {
    if (!saddleStats?.length || !riderStats?.length) return [];
    const riderMap = new Map();
    riderStats.forEach((row) => {
      riderMap.set(row.center.toFixed(3), row);
    });
    const ratioSeries = [];
    saddleStats.forEach((row) => {
      const riderRow = riderMap.get(row.center.toFixed(3));
      if (!riderRow) return;
      if (!Number.isFinite(row.p90) || !Number.isFinite(riderRow.p90) || row.p90 === 0) return;
      ratioSeries.push({
        center: row.center,
        ratio: riderRow.p90 / row.p90,
        delta: riderRow.p90 - row.p90,
      });
    });
    return ratioSeries;
  };

  const buildDeltaSeries = (saddleStats, riderStats, key) => {
    if (!saddleStats?.length || !riderStats?.length) return [];
    const riderMap = new Map();
    riderStats.forEach((row) => {
      riderMap.set(row.center.toFixed(3), row);
    });
    const result = [];
    saddleStats.forEach((row) => {
      const riderRow = riderMap.get(row.center.toFixed(3));
      if (!riderRow) return;
      const left = row[key];
      const right = riderRow[key];
      if (!Number.isFinite(left) || !Number.isFinite(right)) return;
      result.push({ center: row.center, value: right - left });
    });
    return result;
  };

  const buildWindowedTraces = (saddleStats, riderStats, ratioSeries) => {
    const traces = [];
    const pushTrace = (stats, key, name, color, dash, axis = "y") => {
      if (!stats?.length) return;
      const x = [];
      const y = [];
      stats.forEach((row) => {
        if (!Number.isFinite(row[key])) return;
        x.push(row.center);
        y.push(row[key]);
      });
      if (!x.length) return;
      traces.push({
        x,
        y,
        type: "scatter",
        mode: "lines",
        name,
        line: { color, width: 1.4, dash },
        yaxis: axis,
      });
    };

    pushTrace(saddleStats, "p50", "P50 selle", "#2f8cff", "solid");
    pushTrace(saddleStats, "p90", "P90 selle", "#2f8cff", "dash");
    pushTrace(saddleStats, "p99", "P99 selle", "#2f8cff", "dot");
    pushTrace(riderStats, "p50", "P50 cavalier", "#ffb84d", "solid");
    pushTrace(riderStats, "p90", "P90 cavalier", "#ffb84d", "dash");
    pushTrace(riderStats, "p99", "P99 cavalier", "#ffb84d", "dot");

    pushTrace(saddleStats, "rms", "RMS selle", "#7bd3a6", "solid", "y2");
    pushTrace(riderStats, "rms", "RMS cavalier", "#7bd3a6", "dash", "y2");
    pushTrace(saddleStats, "crest", "Crest selle", "#d48cf5", "solid", "y2");
    pushTrace(riderStats, "crest", "Crest cavalier", "#d48cf5", "dash", "y2");

    if (ratioSeries?.length) {
      const ratioX = [];
      const ratioY = [];
      const deltaY = [];
      ratioSeries.forEach((row) => {
        if (Number.isFinite(row.ratio)) {
          ratioX.push(row.center);
          ratioY.push(row.ratio);
        }
        if (Number.isFinite(row.delta)) {
          deltaY.push(row.delta);
        }
      });
      if (ratioX.length) {
        traces.push({
          x: ratioX,
          y: ratioY,
          type: "scatter",
          mode: "lines",
          name: "Ratio P90 cav/selle",
          line: { color: "#6ee7ff", width: 1.6 },
          yaxis: "y2",
        });
      }
      if (ratioX.length && deltaY.length === ratioX.length) {
        traces.push({
          x: ratioX,
          y: deltaY,
          type: "scatter",
          mode: "lines",
          name: "Delta P90 cav-selle",
          line: { color: "#a0aec0", width: 1.2, dash: "dot" },
          yaxis: "y2",
        });
      }
    }

    return traces;
  };

  const buildCorrelationTraces = (series) => {
    if (!series?.length) return [];
    const x = [];
    const corr = [];
    const lag = [];
    series.forEach((row) => {
      if (!Number.isFinite(row.center)) return;
      x.push(row.center);
      corr.push(Number.isFinite(row.corr) ? row.corr : null);
      lag.push(Number.isFinite(row.lagMs) ? row.lagMs : null);
    });
    return [
      {
        x,
        y: corr,
        type: "scatter",
        mode: "lines",
        name: "Corr max",
        line: { color: "#7bd3a6", width: 1.6 },
      },
      {
        x,
        y: lag,
        type: "scatter",
        mode: "lines",
        name: "Lag (ms)",
        line: { color: "#ff8fab", width: 1.4, dash: "dash" },
        yaxis: "y2",
      },
    ];
  };

  const buildBandpowerTraces = (saddleFeatures, riderFeatures, deltaHfSeries) => {
    const traces = [];
    const pushTrace = (stats, key, name, color, dash, axis = "y") => {
      if (!stats?.length) return;
      const x = [];
      const y = [];
      stats.forEach((row) => {
        if (!Number.isFinite(row[key])) return;
        x.push(row.center);
        y.push(row[key]);
      });
      if (!x.length) return;
      traces.push({
        x,
        y,
        type: "scatter",
        mode: "lines",
        name,
        line: { color, width: 1.4, dash },
        yaxis: axis,
      });
    };

    pushTrace(saddleFeatures, "hfRatio", "HF ratio selle", "#2f8cff", "solid");
    pushTrace(riderFeatures, "hfRatio", "HF ratio cavalier", "#ffb84d", "solid");
    pushTrace(saddleFeatures, "entropy", "Entropy selle", "#7bd3a6", "solid", "y2");
    pushTrace(riderFeatures, "entropy", "Entropy cavalier", "#7bd3a6", "dash", "y2");

    if (deltaHfSeries?.length) {
      const x = [];
      const y = [];
      deltaHfSeries.forEach((row) => {
        if (!Number.isFinite(row.value)) return;
        x.push(row.center);
        y.push(row.value);
      });
      if (x.length) {
        traces.push({
          x,
          y,
          type: "scatter",
          mode: "lines",
          name: "Delta HF cav-selle",
          line: { color: "#a0aec0", width: 1.2, dash: "dot" },
        });
      }
    }

    return traces;
  };

  const leftMagnitudePlotData = useMemo(
    () => createMagnitudePlotData(leftData?.saddle, leftData?.rider),
    [leftData],
  );
  const rightMagnitudePlotData = useMemo(
    () => createMagnitudePlotData(rightData?.saddle, rightData?.rider),
    [rightData],
  );
  const leftStatsSaddle = useMemo(
    () => computeWindowedStats(leftData?.saddle, windowSeconds, stepSeconds, zoomRange),
    [leftData, windowSeconds, stepSeconds, zoomRange],
  );
  const leftStatsRider = useMemo(
    () => computeWindowedStats(leftData?.rider, windowSeconds, stepSeconds, zoomRange),
    [leftData, windowSeconds, stepSeconds, zoomRange],
  );
  const rightStatsSaddle = useMemo(
    () => computeWindowedStats(rightData?.saddle, windowSeconds, stepSeconds, zoomRange),
    [rightData, windowSeconds, stepSeconds, zoomRange],
  );
  const rightStatsRider = useMemo(
    () => computeWindowedStats(rightData?.rider, windowSeconds, stepSeconds, zoomRange),
    [rightData, windowSeconds, stepSeconds, zoomRange],
  );

  const leftRatioSeries = useMemo(
    () => buildRatioSeries(leftStatsSaddle, leftStatsRider),
    [leftStatsSaddle, leftStatsRider],
  );
  const rightRatioSeries = useMemo(
    () => buildRatioSeries(rightStatsSaddle, rightStatsRider),
    [rightStatsSaddle, rightStatsRider],
  );

  const leftCorrelation = useMemo(
    () => computeSlidingCorrelation(
      leftData?.saddle,
      leftData?.rider,
      windowSeconds,
      stepSeconds,
      lagSamples,
      zoomRange,
    ),
    [leftData, windowSeconds, stepSeconds, lagSamples, zoomRange],
  );
  const rightCorrelation = useMemo(
    () => computeSlidingCorrelation(
      rightData?.saddle,
      rightData?.rider,
      windowSeconds,
      stepSeconds,
      lagSamples,
      zoomRange,
    ),
    [rightData, windowSeconds, stepSeconds, lagSamples, zoomRange],
  );

  const leftBandSaddle = useMemo(
    () => computeBandpowerFeatures(leftData?.saddle, windowSeconds, stepSeconds, zoomRange),
    [leftData, windowSeconds, stepSeconds, zoomRange],
  );
  const leftBandRider = useMemo(
    () => computeBandpowerFeatures(leftData?.rider, windowSeconds, stepSeconds, zoomRange),
    [leftData, windowSeconds, stepSeconds, zoomRange],
  );
  const rightBandSaddle = useMemo(
    () => computeBandpowerFeatures(rightData?.saddle, windowSeconds, stepSeconds, zoomRange),
    [rightData, windowSeconds, stepSeconds, zoomRange],
  );
  const rightBandRider = useMemo(
    () => computeBandpowerFeatures(rightData?.rider, windowSeconds, stepSeconds, zoomRange),
    [rightData, windowSeconds, stepSeconds, zoomRange],
  );

  const leftDeltaHf = useMemo(
    () => buildDeltaSeries(leftBandSaddle, leftBandRider, "hfRatio"),
    [leftBandSaddle, leftBandRider],
  );
  const rightDeltaHf = useMemo(
    () => buildDeltaSeries(rightBandSaddle, rightBandRider, "hfRatio"),
    [rightBandSaddle, rightBandRider],
  );

  const leftWindowedTraces = useMemo(
    () => buildWindowedTraces(leftStatsSaddle, leftStatsRider, leftRatioSeries),
    [leftStatsSaddle, leftStatsRider, leftRatioSeries],
  );
  const rightWindowedTraces = useMemo(
    () => buildWindowedTraces(rightStatsSaddle, rightStatsRider, rightRatioSeries),
    [rightStatsSaddle, rightStatsRider, rightRatioSeries],
  );
  const leftCorrelationTraces = useMemo(
    () => buildCorrelationTraces(leftCorrelation),
    [leftCorrelation],
  );
  const rightCorrelationTraces = useMemo(
    () => buildCorrelationTraces(rightCorrelation),
    [rightCorrelation],
  );
  const leftBandTraces = useMemo(
    () => buildBandpowerTraces(leftBandSaddle, leftBandRider, leftDeltaHf),
    [leftBandSaddle, leftBandRider, leftDeltaHf],
  );
  const rightBandTraces = useMemo(
    () => buildBandpowerTraces(rightBandSaddle, rightBandRider, rightDeltaHf),
    [rightBandSaddle, rightBandRider, rightDeltaHf],
  );

  // Fonction pour formater les secondes en mm:ss
  const formatTimeAxis = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${String(secs).padStart(2, '0')}`;
  };

  const plotLayoutBase = {
    paper_bgcolor: "#0f1419",
    plot_bgcolor: "#1a1f2e",
    font: { color: "#e8edf8" },
    margin: { l: 50, r: 20, t: 10, b: 40 },
    xaxis: { 
      title: "Temps (mm:ss)", 
      gridcolor: "#2a3042", 
      color: "#e8edf8",
      tickformat: "%M:%S",
      tickvals: undefined,
      ticktext: undefined,
    },
    yaxis: { gridcolor: "#2a3042", color: "#e8edf8", automargin: true },
    hovermode: "closest",
    showlegend: true,
    legend: { x: 1, xanchor: "right", y: 1, font: { size: 10 } },
  };

  const plotLayoutSeconds = {
    paper_bgcolor: "#0f1419",
    plot_bgcolor: "#1a1f2e",
    font: { color: "#e8edf8" },
    margin: { l: 50, r: 20, t: 10, b: 40 },
    xaxis: { title: "Temps (s)", gridcolor: "#2a3042", color: "#e8edf8" },
    yaxis: { gridcolor: "#2a3042", color: "#e8edf8", automargin: true },
    hovermode: "closest",
    showlegend: true,
    legend: { x: 1, xanchor: "right", y: 1, font: { size: 10 } },
  };

  const windowedLayout = {
    ...plotLayoutSeconds,
    yaxis: { ...plotLayoutSeconds.yaxis, title: "P50 / P90 / P99" },
    yaxis2: {
      title: "RMS / Crest / Ratio",
      overlaying: "y",
      side: "right",
      color: "#7bd3a6",
      showgrid: false,
    },
  };

  const correlationLayout = {
    ...plotLayoutSeconds,
    yaxis: { ...plotLayoutSeconds.yaxis, title: "Corr max" },
    yaxis2: {
      title: "Lag (ms)",
      overlaying: "y",
      side: "right",
      color: "#ff8fab",
      showgrid: false,
    },
  };

  const bandpowerLayout = {
    ...plotLayoutSeconds,
    yaxis: { ...plotLayoutSeconds.yaxis, title: "HF ratio" },
    yaxis2: {
      title: "Entropy",
      overlaying: "y",
      side: "right",
      color: "#7bd3a6",
      showgrid: false,
    },
  };

  const applyZoomToSecondsLayout = (layout, range) => {
    if (!range) return layout;
    return {
      ...layout,
      xaxis: {
        ...layout.xaxis,
        range: [range.start, range.end],
      },
    };
  };

  function buildMagnitudeLayout(saddleData, riderData, range) {
    const values = [];
    if (saddleData?.gyroMagnitude?.length) values.push(...saddleData.gyroMagnitude);
    if (riderData?.gyroMagnitude?.length) values.push(...riderData.gyroMagnitude);
    const finiteValues = values.filter((v) => Number.isFinite(v));
    if (!finiteValues.length) return plotLayoutBase;
    const min = Math.min(...finiteValues);
    const max = Math.max(...finiteValues);
    const span = max - min;
    const pad = span > 0 ? span * 0.08 : Math.max(1, Math.abs(max) * 0.05);
    return {
      ...plotLayoutBase,
      xaxis: {
        ...plotLayoutBase.xaxis,
        range: range ? [secondsToDate(range.start), secondsToDate(range.end)] : undefined,
      },
      yaxis: {
        ...plotLayoutBase.yaxis,
        range: [min - pad, max + pad],
      },
    };
  }

  const leftMagnitudeLayout = useMemo(
    () => buildMagnitudeLayout(leftData?.saddle, leftData?.rider, zoomRange),
    [leftData, zoomRange],
  );
  const rightMagnitudeLayout = useMemo(
    () => buildMagnitudeLayout(rightData?.saddle, rightData?.rider, zoomRange),
    [rightData, zoomRange],
  );
  const windowedLayoutWithZoom = useMemo(
    () => applyZoomToSecondsLayout(windowedLayout, zoomRange),
    [windowedLayout, zoomRange],
  );
  const correlationLayoutWithZoom = useMemo(
    () => applyZoomToSecondsLayout(correlationLayout, zoomRange),
    [correlationLayout, zoomRange],
  );
  const bandpowerLayoutWithZoom = useMemo(
    () => applyZoomToSecondsLayout(bandpowerLayout, zoomRange),
    [bandpowerLayout, zoomRange],
  );
  const selectStyle = {
    width: "100%",
    padding: "8px 12px",
    background: "#1a1f2e",
    border: "1px solid #2a3042",
    borderRadius: "6px",
    color: "#e8edf8",
    fontSize: "14px",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: "12px", padding: "12px", overflow: "auto" }}>
      {/* Barre de sélection */}
      <div style={{ display: "flex", gap: "20px", padding: "12px 20px", background: "#0f1419", borderRadius: "8px" }}>
        <div style={{ flex: 1 }}>
          <label style={{ display: "block", marginBottom: "6px", fontSize: "13px", color: "#8b95a7" }}>
            Sample Gauche (trait plein)
          </label>
          <select value={leftSample?.uid || ""} onChange={handleLeftSampleChange} style={selectStyle}>
            <option value="">-- Sélectionner un sample --</option>
            {samples.filter(s => s.source === "local").length > 0 && (
              <optgroup label="📁 Local">
                {samples.filter(s => s.source === "local").map(sample => (
                  <option key={sample.uid} value={sample.uid}>
                    📁 {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.phaseType || sample.displayName} {sample.startTime != null ? `(${sample.startTime?.toFixed(2)}s - ${sample.endTime?.toFixed(2)}s)` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {samples.filter(s => s.source === "cloud").length > 0 && (
              <optgroup label="☁️ Cloud">
                {samples.filter(s => s.source === "cloud").map(sample => (
                  <option key={sample.uid} value={sample.uid}>
                    ☁️ {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.displayName || sample.baseName}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>

        <div style={{ flex: 1 }}>
          <label style={{ display: "block", marginBottom: "6px", fontSize: "13px", color: "#8b95a7" }}>
            Sample Droit (trait pointillé)
          </label>
          <select value={rightSample?.uid || ""} onChange={handleRightSampleChange} style={selectStyle}>
            <option value="">-- Sélectionner un sample --</option>
            {samples.filter(s => s.source === "local").length > 0 && (
              <optgroup label="📁 Local">
                {samples.filter(s => s.source === "local").map(sample => (
                  <option key={sample.uid} value={sample.uid}>
                    📁 {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.phaseType || sample.displayName} {sample.startTime != null ? `(${sample.startTime?.toFixed(2)}s - ${sample.endTime?.toFixed(2)}s)` : ''}
                  </option>
                ))}
              </optgroup>
            )}
            {samples.filter(s => s.source === "cloud").length > 0 && (
              <optgroup label="☁️ Cloud">
                {samples.filter(s => s.source === "cloud").map(sample => (
                  <option key={sample.uid} value={sample.uid}>
                    ☁️ {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.displayName || sample.baseName}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
      </div>

      {/* Zoom intervalle */}
      <div style={{ display: "flex", gap: "12px", padding: "10px 16px", background: "#0f1419", borderRadius: "8px", alignItems: "center" }}>
        <span style={{ fontSize: "12px", color: "#8b95a7" }}>Zoom (s)</span>
        <input
          type="number"
          step="0.1"
          placeholder="Debut"
          value={zoomStart}
          onChange={(e) => setZoomStart(e.target.value)}
          style={{ width: "110px", padding: "6px 8px", background: "#1a1f2e", border: "1px solid #2a3042", borderRadius: "6px", color: "#e8edf8" }}
        />
        <input
          type="number"
          step="0.1"
          placeholder="Fin"
          value={zoomEnd}
          onChange={(e) => setZoomEnd(e.target.value)}
          style={{ width: "110px", padding: "6px 8px", background: "#1a1f2e", border: "1px solid #2a3042", borderRadius: "6px", color: "#e8edf8" }}
        />
        <button
          type="button"
          onClick={() => {
            setZoomStart("");
            setZoomEnd("");
          }}
          style={{ padding: "6px 12px", borderRadius: "6px", border: "1px solid #2a3042", background: "#1a1f2e", color: "#e8edf8", cursor: "pointer" }}
        >
          Reinitialiser
        </button>
        <span style={{ fontSize: "11px", color: "#6b7280" }}>Fenetre {Math.round(windowSeconds * 1000)}ms, pas {Math.round(stepSeconds * 1000)}ms</span>
      </div>

      {/* Zone de vidéos */}
      <div style={{ display: "flex", gap: "12px", height: "280px", flexShrink: 0 }}>
        <div style={{ flex: 1, background: "#0f1419", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          {leftVideoUrl ? (
            <video
              ref={leftVideoRef}
              src={leftVideoUrl}
              controls
              onTimeUpdate={(e) => handleTimeUpdate(e, true)}
              onPlay={() => handlePlay(true)}
              onPause={() => handlePause(true)}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          ) : (
            <div style={{ color: "#6b7280", textAlign: "center" }}>
              <p>Aucune vidéo (gauche)</p>
            </div>
          )}
        </div>

        <div style={{ flex: 1, background: "#0f1419", borderRadius: "8px", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
          {rightVideoUrl ? (
            <video
              ref={rightVideoRef}
              src={rightVideoUrl}
              controls
              onTimeUpdate={(e) => handleTimeUpdate(e, false)}
              onPlay={() => handlePlay(false)}
              onPause={() => handlePause(false)}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          ) : (
            <div style={{ color: "#6b7280", textAlign: "center" }}>
              <p>Aucune vidéo (droite)</p>
            </div>
          )}
        </div>
      </div>

      {/* Magnitudes selle + cavalier */}
      <div style={{ display: "flex", gap: "12px", flex: 1 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
          <h3 style={{ margin: 0, fontSize: "14px", color: "#8b95a7", textAlign: "center" }}>Sample Gauche</h3>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "320px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>|ω| brut (selle + cavalier)</h4>
            {leftMagnitudePlotData.length ? (
              <Plot data={leftMagnitudePlotData} layout={leftMagnitudeLayout} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "280px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Stats fenetrees |ω| (P50/P90/P99, RMS, crest)</h4>
            {leftWindowedTraces.length ? (
              <Plot data={leftWindowedTraces} layout={windowedLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Stats indisponibles</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "240px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Correlation glissante (lag ±150ms)</h4>
            {leftCorrelationTraces.length ? (
              <Plot data={leftCorrelationTraces} layout={correlationLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Correlation indisponible</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "240px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Bandpower + entropie (HF ratio)</h4>
            {leftBandTraces.length ? (
              <Plot data={leftBandTraces} layout={bandpowerLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Bandpower indisponible</div>
            )}
          </div>
        </div>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
          <h3 style={{ margin: 0, fontSize: "14px", color: "#8b95a7", textAlign: "center" }}>Sample Droit</h3>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "320px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>|ω| brut (selle + cavalier)</h4>
            {rightMagnitudePlotData.length ? (
              <Plot data={rightMagnitudePlotData} layout={rightMagnitudeLayout} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "280px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Stats fenetrees |ω| (P50/P90/P99, RMS, crest)</h4>
            {rightWindowedTraces.length ? (
              <Plot data={rightWindowedTraces} layout={windowedLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Stats indisponibles</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "240px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Correlation glissante (lag ±150ms)</h4>
            {rightCorrelationTraces.length ? (
              <Plot data={rightCorrelationTraces} layout={correlationLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Correlation indisponible</div>
            )}
          </div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", minHeight: "240px", display: "flex", flexDirection: "column" }}>
            <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Bandpower + entropie (HF ratio)</h4>
            {rightBandTraces.length ? (
              <Plot data={rightBandTraces} layout={bandpowerLayoutWithZoom} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Bandpower indisponible</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
