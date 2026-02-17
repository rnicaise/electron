import { useEffect, useMemo, useRef, useState } from "react";
import Papa from "papaparse";

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("fr-FR");
};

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
    dominantFreq: freqs[maxIdx],
    dominantPower: power[maxIdx],
    power,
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
  return { times: gridTimes, values: gridValues };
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
  const accMagnitude = accX.map((ax, i) => Math.sqrt(ax ** 2 + accY[i] ** 2 + accZ[i] ** 2));

  return { times, accMagnitude };
};

const computeSampleAnalysis = (saddleSeries, riderSeries) => {
  if (!saddleSeries?.times?.length || !saddleSeries?.accMagnitude?.length) return null;
  const sampleRate = estimateSampleRate(saddleSeries.times);
  if (!Number.isFinite(sampleRate)) return null;
  const resampled = resampleSeries(saddleSeries.times, saddleSeries.accMagnitude, 512);
  if (!resampled) return null;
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
  const spectralEntropy = psd ? computeSpectralEntropy(psd.power) : null;
  const cross = riderSeries ? computeCrossCorrelation(saddleSeries, riderSeries) : null;

  return {
    cv,
    autocorrValue: autocorr?.value ?? null,
    autocorrLag: autocorr?.lagSeconds ?? null,
    dominantFreq: psd?.dominantFreq ?? null,
    spectralEntropy,
    corr: cross?.corr ?? null,
    lagMs: cross?.lagMs ?? null,
  };
};

export default function CloudSamples() {
  const [samples, setSamples] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [nameEdits, setNameEdits] = useState({});
  const [analysisById, setAnalysisById] = useState({});
  const analysisRunId = useRef(0);

  const sortedSamples = useMemo(() => {
    return [...samples].sort((a, b) =>
      String(b.uploaded_at || "").localeCompare(String(a.uploaded_at || "")),
    );
  }, [samples]);

  const loadSamples = async () => {
    if (!window.electronAPI?.cloudListSamples) {
      setError("Electron API indisponible. Lance l'app via npm run electron:dev.");
      return;
    }
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const result = await window.electronAPI.cloudListSamples();
      if (result.success) {
        setSamples(result.samples || []);
        if (window.electronAPI?.cloudDownloadSample) {
          const runId = Date.now();
          analysisRunId.current = runId;
          setAnalysisById({});
          for (const sample of result.samples || []) {
            if (analysisRunId.current !== runId) break;
            setAnalysisById((prev) => ({
              ...prev,
              [sample.id]: { status: "loading" },
            }));
            try {
              const download = await window.electronAPI.cloudDownloadSample({
                sampleId: sample.id,
              });
              if (!download.success) {
                setAnalysisById((prev) => ({
                  ...prev,
                  [sample.id]: { status: "error", error: download.error },
                }));
                continue;
              }
              let saddleSeries = null;
              let riderSeries = null;
              if (download.csvSaddlePath) {
                const csvText = await window.electronAPI.readFile(download.csvSaddlePath);
                const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
                saddleSeries = parseCsvData(parsed.data, parsed.meta.fields || []);
              }
              if (download.csvRiderPath) {
                const csvText = await window.electronAPI.readFile(download.csvRiderPath);
                const parsed = Papa.parse(csvText, { header: true, dynamicTyping: false, skipEmptyLines: true });
                riderSeries = parseCsvData(parsed.data, parsed.meta.fields || []);
              }
              const analysis = computeSampleAnalysis(saddleSeries, riderSeries);
              setAnalysisById((prev) => ({
                ...prev,
                [sample.id]: { status: "ready", analysis },
              }));
            } catch (analysisError) {
              setAnalysisById((prev) => ({
                ...prev,
                [sample.id]: { status: "error", error: analysisError.message },
              }));
            }
          }
        }
      } else {
        setError(result.error || "Impossible de charger les echantillons.");
      }
    } catch (err) {
      setError(err.message || "Erreur lors du chargement.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSamples();
  }, []);

  const formatMetric = (value, digits = 2, suffix = "") => {
    if (!Number.isFinite(value)) return "N/A";
    return `${value.toFixed(digits)}${suffix}`;
  };

  const handleRename = async (sample) => {
    if (!sample?.id) return;
    const nextName = String(nameEdits[sample.id] ?? "").trim();
    if (!nextName) {
      setError("Le nom ne peut pas etre vide.");
      return;
    }
    if (!window.electronAPI?.cloudRenameSample) {
      setError("Renommage indisponible.");
      return;
    }
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const result = await window.electronAPI.cloudRenameSample({
        sampleId: sample.id,
        name: nextName,
      });
      if (result.success) {
        setSamples((prev) =>
          prev.map((item) =>
            item.id === sample.id ? { ...item, name: nextName } : item,
          ),
        );
        setSuccess(`Renomme: ${nextName}`);
      } else {
        setError(result.error || "Impossible de renommer.");
      }
    } catch (err) {
      setError(err.message || "Erreur lors du renommage.");
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (sample) => {
    if (!sample?.id) return;
    if (!window.electronAPI?.cloudDeleteSample) {
      setError("Suppression indisponible.");
      return;
    }
    if (!confirm(`Supprimer "${sample.name}" du cloud ?`)) return;
    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const result = await window.electronAPI.cloudDeleteSample({
        sampleId: sample.id,
      });
      if (result.success) {
        setSamples((prev) => prev.filter((item) => item.id !== sample.id));
        setSuccess("Echantillon supprime.");
      } else {
        setError(result.error || "Impossible de supprimer.");
      }
    } catch (err) {
      setError(err.message || "Erreur lors de la suppression.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="cloud-samples">
      <div className="cloud-header">
        <div>
          <h1>Echantillons en ligne</h1>
          <p className="subtitle">
            Liste, renommage et suppression des echantillons stockes dans Supabase.
          </p>
        </div>
        <button className="ghost" onClick={loadSamples} disabled={loading}>
          {loading ? "Chargement..." : "Rafraichir"}
        </button>
      </div>

      {error && <div className="error">❌ {error}</div>}
      {success && <div className="cloud-success">✅ {success}</div>}

      <div className="cloud-list">
        {sortedSamples.length === 0 && !loading && (
          <div className="empty-state">Aucun echantillon en ligne.</div>
        )}
        {sortedSamples.map((sample) => {
          const editValue =
            nameEdits[sample.id] !== undefined
              ? nameEdits[sample.id]
              : sample.name || "";
          const analysisState = analysisById[sample.id];
          const analysis = analysisState?.analysis || null;
          return (
            <div key={sample.id} className="cloud-card">
              <div className="cloud-card-header">
                <div className="cloud-title">
                  <strong>{sample.name || sample.id}</strong>
                  <span className="cloud-date">{formatDate(sample.uploaded_at)}</span>
                </div>
                <div className="cloud-tags">
                  {sample.has_saddle && <span className="cloud-tag">selle</span>}
                  {sample.has_rider && <span className="cloud-tag">cavalier</span>}
                  {sample.has_video && <span className="cloud-tag">video</span>}
                </div>
              </div>

              <div className="cloud-actions">
                <input
                  className="cloud-name-input"
                  value={editValue}
                  onChange={(event) =>
                    setNameEdits((prev) => ({
                      ...prev,
                      [sample.id]: event.target.value,
                    }))
                  }
                  placeholder="Nom de l'echantillon"
                />
                <button
                  className="ghost"
                  onClick={() => handleRename(sample)}
                  disabled={loading}
                >
                  Renommer
                </button>
                <button
                  className="ghost danger"
                  onClick={() => handleDelete(sample)}
                  disabled={loading}
                >
                  Supprimer
                </button>
              </div>

              <div className="cloud-metrics">
                {analysisState?.status === "loading" && (
                  <span className="cloud-metric muted">Analyse en cours...</span>
                )}
                {analysisState?.status === "error" && (
                  <span className="cloud-metric error">Analyse indisponible</span>
                )}
                {analysisState?.status === "ready" && analysis && (
                  <>
                    <span className="cloud-metric">CV inter-pics: {formatMetric(analysis.cv, 3)}</span>
                    <span className="cloud-metric">Autocorr peak: {formatMetric(analysis.autocorrValue, 2)}</span>
                    <span className="cloud-metric">Lag autocorr: {formatMetric(analysis.autocorrLag, 2, "s")}</span>
                    <span className="cloud-metric">Freq dominante: {formatMetric(analysis.dominantFreq, 2, "Hz")}</span>
                    <span className="cloud-metric">Entropie spectrale: {formatMetric(analysis.spectralEntropy, 2)}</span>
                    <span className="cloud-metric">Corr selle-cavalier: {formatMetric(analysis.corr, 2)}</span>
                    <span className="cloud-metric">Lag selle-cavalier: {formatMetric(analysis.lagMs, 0, "ms")}</span>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
