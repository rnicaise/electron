import { useEffect, useMemo, useState } from "react";
import Plot from "react-plotly.js";
import Papa from "papaparse";

const ALIGN_OFFSET = 18;
const STEP_MIN_DURATION = 0.35;
const RISKY_COOLDOWN = 1.5;
const CORR_WINDOW = 0.4;

const steps = [
  "0. Pré-processing & Alignement",
  "1. Baselines session (P99)",
  "2. Seuils medium (risky)",
  "3. Risky detection (0.35s)",
  "4. Hard impact / Deploy",
  "5. Tilt rule",
  "6. Correlation support",
  "7. Flags finaux (state machine)",
];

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

const percentile = (values, p) => {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const low = Math.floor(idx);
  const high = Math.ceil(idx);
  if (low === high) return sorted[low];
  const weight = idx - low;
  return sorted[low] * (1 - weight) + sorted[high] * weight;
};

const mean = (values) => {
  if (!values?.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const maxFloor = (value, floor) => Math.max(value ?? 0, floor);

const movingAverage = (values, windowSize = 5) => {
  if (!values?.length) return [];
  const result = new Array(values.length).fill(null);
  let sum = 0;
  let count = 0;
  const queue = [];
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    queue.push(v);
    if (Number.isFinite(v)) {
      sum += v;
      count += 1;
    }
    if (queue.length > windowSize) {
      const removed = queue.shift();
      if (Number.isFinite(removed)) {
        sum -= removed;
        count -= 1;
      }
    }
    result[i] = count > 0 ? sum / count : null;
  }
  return result;
};

const buildSegments = (flags, times) => {
  const segments = [];
  let start = null;
  for (let i = 0; i < flags.length; i += 1) {
    if (flags[i] && start === null) start = i;
    const isEnding = start !== null && (!flags[i] || i === flags.length - 1);
    if (isEnding) {
      const end = flags[i] && i === flags.length - 1 ? i : i - 1;
      if (end >= start) {
        segments.push({
          startIdx: start,
          endIdx: end,
          start: times[start],
          end: times[end],
          duration: times[end] - times[start],
        });
      }
      start = null;
    }
  }
  return segments;
};

const detectSustainedWithCooldown = (candidate, times, minDuration, cooldown) => {
  const flags = new Array(candidate.length).fill(false);
  let lastEventStart = -Infinity;
  let runStart = null;

  for (let i = 0; i < candidate.length; i += 1) {
    if (candidate[i] && runStart === null) runStart = i;
    const ending = runStart !== null && (!candidate[i] || i === candidate.length - 1);
    if (ending) {
      const end = candidate[i] && i === candidate.length - 1 ? i : i - 1;
      const duration = times[end] - times[runStart];
      const enough = duration >= minDuration;
      const afterCooldown = times[runStart] - lastEventStart >= cooldown;
      if (enough && afterCooldown) {
        for (let j = runStart; j <= end; j += 1) flags[j] = true;
        lastEventStart = times[runStart];
      }
      runStart = null;
    }
  }
  return flags;
};

const rollingCorrelation = (x, y, times, windowSec) => {
  const corr = new Array(times.length).fill(null);
  let start = 0;
  for (let i = 0; i < times.length; i += 1) {
    while (start < i && times[i] - times[start] > windowSec) start += 1;
    const n = i - start + 1;
    if (n < 5) continue;

    let sumX = 0;
    let sumY = 0;
    let sumX2 = 0;
    let sumY2 = 0;
    let sumXY = 0;
    let count = 0;

    for (let j = start; j <= i; j += 1) {
      const xv = x[j];
      const yv = y[j];
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      sumX += xv;
      sumY += yv;
      sumX2 += xv * xv;
      sumY2 += yv * yv;
      sumXY += xv * yv;
      count += 1;
    }

    if (count < 5) continue;
    const num = count * sumXY - sumX * sumY;
    const den = Math.sqrt((count * sumX2 - sumX * sumX) * (count * sumY2 - sumY * sumY));
    if (den > 0) corr[i] = num / den;
  }
  return corr;
};

const detectCorrDrop = (corrValues, times, lookbackSec = 2.0) => {
  const flags = new Array(corrValues.length).fill(false);
  let start = 0;
  for (let i = 0; i < corrValues.length; i += 1) {
    while (start < i && times[i] - times[start] > lookbackSec) start += 1;
    const curr = corrValues[i];
    if (!Number.isFinite(curr)) continue;
    let localMax = -Infinity;
    for (let j = start; j <= i; j += 1) {
      if (Number.isFinite(corrValues[j])) localMax = Math.max(localMax, corrValues[j]);
    }
    if (!Number.isFinite(localMax)) continue;
    flags[i] = localMax > 0.5 && curr < 0.15 && (localMax - curr) > 0.5;
  }
  return flags;
};

const phaseStateFromCorr = (corr, times) => {
  const phase = new Array(corr.length).fill("together");
  let current = "together";
  let belowStart = null;

  for (let i = 0; i < corr.length; i += 1) {
    const c = corr[i];
    if (Number.isFinite(c) && c > 0.3) {
      current = "together";
      belowStart = null;
    } else if (Number.isFinite(c) && c < 0.15) {
      if (belowStart === null) belowStart = times[i];
      if (times[i] - belowStart >= 1.5) current = "separated";
    }
    phase[i] = current;
  }

  const separatedLong = new Array(corr.length).fill(false);
  let sepStart = null;
  for (let i = 0; i < phase.length; i += 1) {
    if (phase[i] === "separated") {
      if (sepStart === null) sepStart = times[i];
      separatedLong[i] = times[i] - sepStart >= 3.0;
    } else {
      sepStart = null;
    }
  }

  return { phase, separatedLong };
};

const parseCsvData = (rows, fields = []) => {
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

  const accMagnitudeRaw = accX.map((ax, i) => Math.sqrt(ax ** 2 + accY[i] ** 2 + accZ[i] ** 2));
  const gyroMagnitudeRaw = gyroX.map((gx, i) => Math.sqrt(gx ** 2 + gyroY[i] ** 2 + gyroZ[i] ** 2));

  const accScale = (percentile(accMagnitudeRaw, 0.5) ?? 0) > 30 ? 1 / 1000 : 1;
  const gyroScale = (percentile(gyroMagnitudeRaw, 0.5) ?? 0) > 200 ? 1 / 1000 : 1;

  const accMagnitude = accMagnitudeRaw.map((v) => v * accScale);
  const gyroMagnitude = gyroMagnitudeRaw.map((v) => v * gyroScale);

  return { times, accMagnitude, gyroMagnitude };
};

const toDate = (seconds) => new Date(seconds * 1000);

const tableStyle = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "12px",
  color: "#e8edf8",
};

export default function AlogoDetection() {
  const [samples, setSamples] = useState([]);
  const [selectedUid, setSelectedUid] = useState("");
  const [selectedSample, setSelectedSample] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const [data, setData] = useState(null);

  useEffect(() => {
    async function loadSamples() {
      try {
        const localList = await window.electronAPI.listSamples();
        const localSamples = localList
          .filter((s) => s.csvSaddleFile && s.csvRiderFile)
          .map((s) => ({ ...s, source: "local", uid: `local_${s.baseName}` }));

        let cloudSamples = [];
        try {
          const cloudResult = await window.electronAPI.cloudListSamples();
          if (cloudResult.success && cloudResult.samples) {
            cloudSamples = cloudResult.samples
              .filter((s) => s.has_saddle && s.has_rider)
              .map((s) => ({
                baseName: s.id,
                displayName: s.name,
                dateStr: s.uploaded_at ? new Date(s.uploaded_at).toLocaleString("fr-FR") : "",
                source: "cloud",
                uid: `cloud_${s.id}`,
                cloudId: s.id,
              }));
          }
        } catch (cloudError) {
          console.warn("Cloud list unavailable:", cloudError.message);
        }

        setSamples([...localSamples, ...cloudSamples]);
      } catch (loadError) {
        setError(`Chargement samples impossible: ${loadError.message}`);
      }
    }

    loadSamples();
  }, []);

  const loadSampleData = async (sample) => {
    const out = { rider: null, saddle: null };

    if (sample.source === "cloud") {
      const dl = await window.electronAPI.cloudDownloadSample({ sampleId: sample.cloudId });
      if (!dl.success) throw new Error(dl.error || "Téléchargement cloud impossible");
      if (dl.csvRiderPath) {
        const txt = await window.electronAPI.readFile(dl.csvRiderPath);
        const parsed = Papa.parse(txt, { header: true, dynamicTyping: false, skipEmptyLines: true });
        out.rider = parseCsvData(parsed.data, parsed.meta.fields || []);
      }
      if (dl.csvSaddlePath) {
        const txt = await window.electronAPI.readFile(dl.csvSaddlePath);
        const parsed = Papa.parse(txt, { header: true, dynamicTyping: false, skipEmptyLines: true });
        out.saddle = parseCsvData(parsed.data, parsed.meta.fields || []);
      }
    } else {
      const riderText = await window.electronAPI.readFile(sample.csvRiderFile);
      const saddleText = await window.electronAPI.readFile(sample.csvSaddleFile);
      const riderParsed = Papa.parse(riderText, { header: true, dynamicTyping: false, skipEmptyLines: true });
      const saddleParsed = Papa.parse(saddleText, { header: true, dynamicTyping: false, skipEmptyLines: true });
      out.rider = parseCsvData(riderParsed.data, riderParsed.meta.fields || []);
      out.saddle = parseCsvData(saddleParsed.data, saddleParsed.meta.fields || []);
    }

    if (!out.rider || !out.saddle) throw new Error("CSV veste/selle incomplets ou invalides");
    return out;
  };

  const handleLoad = async () => {
    const sample = samples.find((s) => s.uid === selectedUid);
    setSelectedSample(sample || null);
    if (!sample) return;

    setLoading(true);
    setError("");
    try {
      const loaded = await loadSampleData(sample);
      setData(loaded);
      setStep(0);
    } catch (loadErr) {
      setError(loadErr.message || "Erreur chargement sample");
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  const pipeline = useMemo(() => {
    if (!data?.rider || !data?.saddle) return null;

    const rider = data.rider;
    const saddle = data.saddle;
    const n = Math.min(rider.times.length, saddle.times.length - ALIGN_OFFSET);
    if (n <= 10) return null;

    const times = rider.times.slice(0, n);
    const accV = rider.accMagnitude.slice(0, n);
    const gyroV = rider.gyroMagnitude.slice(0, n);
    const accS = saddle.accMagnitude.slice(ALIGN_OFFSET, ALIGN_OFFSET + n);
    const gyroS = saddle.gyroMagnitude.slice(ALIGN_OFFSET, ALIGN_OFFSET + n);
    const accCombined = accV.map((v, i) => Math.max(v, accS[i]));
    const gyroCombined = gyroV.map((v, i) => Math.max(v, gyroS[i]));

    const p99AccV = percentile(accV, 0.99) ?? 0;
    const p99AccS = percentile(accS, 0.99) ?? 0;
    const p99GyroV = percentile(gyroV, 0.99) ?? 0;
    const p99GyroS = percentile(gyroS, 0.99) ?? 0;

    const th_a = maxFloor(mean([p99AccV, p99AccS]), 0.8);
    const th_g = maxFloor(mean([p99GyroV, p99GyroS]), 4.8);

    const medium_acc = maxFloor(1.9 * th_a, 0.6);
    const medium_rot = maxFloor(1.05 * th_g, 4.0);

    const hard_acc_both = maxFloor(2.6 * th_a, 0.8);
    const hard_acc_one = maxFloor(3.8 * th_a, 1.15);
    const hard_rot = maxFloor(1.15 * th_g, 4.8);

    const riskyCandidate = accCombined.map((a, i) => a >= medium_acc && gyroCombined[i] >= medium_rot);
    const is_risky = detectSustainedWithCooldown(riskyCandidate, times, STEP_MIN_DURATION, RISKY_COOLDOWN);

    const deploy_rule_A = accV.map((aV, i) => aV >= hard_acc_both && accS[i] >= hard_acc_both && gyroCombined[i] >= hard_rot);
    const deploy_rule_B = accV.map((aV, i) => Math.max(aV, accS[i]) >= hard_acc_one && gyroCombined[i] >= hard_rot);

    const cumulativeTilt = new Array(times.length).fill(0);
    for (let i = 1; i < times.length; i += 1) {
      const dt = Math.max(0, times[i] - times[i - 1]);
      cumulativeTilt[i] = cumulativeTilt[i - 1] + Math.abs(gyroCombined[i]) * dt;
    }

    const tilt_0_9s = new Array(times.length).fill(0);
    let start = 0;
    for (let i = 0; i < times.length; i += 1) {
      while (start < i && times[i] - times[start] > 0.9) start += 1;
      tilt_0_9s[i] = cumulativeTilt[i] - (start > 0 ? cumulativeTilt[start - 1] : 0);
    }

    const smallImpact = maxFloor(0.45 * th_a, 0.5);
    const someRotation = maxFloor(0.7 * th_g, 3.5);
    const tilt_rule = tilt_0_9s.map((tilt, i) => tilt >= 130 && accCombined[i] >= smallImpact && gyroCombined[i] >= someRotation);

    const corr_raw = rollingCorrelation(accV, accS, times, CORR_WINDOW);
    const corr_smoothed = movingAverage(corr_raw, 7);
    const corr_drop_condition = detectCorrDrop(corr_smoothed, times, 2.0);

    const { phase, separatedLong } = phaseStateFromCorr(corr_smoothed, times);

    const trigger = deploy_rule_A.map((_, i) => deploy_rule_A[i] || deploy_rule_B[i] || tilt_rule[i]);
    const deploy_flag = trigger.map((v, i) => v && !separatedLong[i]);
    const is_fall_candidate = trigger.map((v, i) => v && corr_drop_condition[i]);

    const events = [
      ...buildSegments(is_risky, times).map((e) => ({ ...e, type: "risky" })),
      ...buildSegments(deploy_rule_A, times).map((e) => ({ ...e, type: "deploy_rule_A" })),
      ...buildSegments(deploy_rule_B, times).map((e) => ({ ...e, type: "deploy_rule_B" })),
      ...buildSegments(tilt_rule, times).map((e) => ({ ...e, type: "tilt_rule" })),
      ...buildSegments(is_fall_candidate, times).map((e) => ({ ...e, type: "fall_candidate" })),
      ...buildSegments(deploy_flag, times).map((e) => ({ ...e, type: "deploy_flag" })),
    ].sort((a, b) => a.start - b.start);

    return {
      times,
      accV,
      accS,
      gyroV,
      gyroS,
      accCombined,
      gyroCombined,
      p99AccV,
      p99AccS,
      p99GyroV,
      p99GyroS,
      th_a,
      th_g,
      medium_acc,
      medium_rot,
      hard_acc_both,
      hard_acc_one,
      hard_rot,
      riskyCandidate,
      is_risky,
      deploy_rule_A,
      deploy_rule_B,
      tilt_0_9s,
      tilt_rule,
      corr_raw,
      corr_smoothed,
      corr_drop_condition,
      phase,
      separatedLong,
      deploy_flag,
      is_fall_candidate,
      events,
    };
  }, [data]);

  const selectStyle = {
    width: "100%",
    padding: "8px 12px",
    background: "#1a1f2e",
    border: "1px solid #2a3042",
    borderRadius: "6px",
    color: "#e8edf8",
    fontSize: "14px",
  };

  const baseLayout = {
    paper_bgcolor: "#0f1419",
    plot_bgcolor: "#0f1419",
    font: { color: "#e8edf8" },
    margin: { l: 60, r: 40, t: 40, b: 40 },
    height: 280,
    legend: { orientation: "h", y: 1.1 },
    xaxis: { type: "date", gridcolor: "#2a3042" },
    yaxis: { gridcolor: "#2a3042" },
  };

  const renderGraphForStep = () => {
    if (!pipeline) return <div style={{ color: "#8b95a7" }}>Chargez un sample veste + selle pour lancer le pipeline.</div>;

    const t = pipeline.times.map(toDate);

    if (step === 0) {
      return (
        <Plot
          data={[
            { x: t, y: pipeline.accV, name: "acc_mag veste (g)", type: "scatter", mode: "lines", line: { color: "#ffb84d" } },
            { x: t, y: pipeline.accS, name: "acc_mag selle (g)", type: "scatter", mode: "lines", line: { color: "#2f8cff" } },
            { x: t, y: pipeline.gyroV, name: "gyro_mag veste (dps)", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#ffd166", dash: "dot" } },
            { x: t, y: pipeline.gyroS, name: "gyro_mag selle (dps)", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#7dc3ff", dash: "dot" } },
          ]}
          layout={{ ...baseLayout, title: "Graph 0 — Raw overlay + alignement block-wise (veste[i] ↔ selle[i+18])", yaxis: { title: "acc_mag (g)", gridcolor: "#2a3042" }, yaxis2: { title: "gyro_mag (dps)", overlaying: "y", side: "right" } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    if (step === 1) {
      return (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
          <Plot
            data={[
              { x: pipeline.accV, type: "histogram", opacity: 0.55, name: "veste" },
              { x: pipeline.accS, type: "histogram", opacity: 0.55, name: "selle" },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `P99 veste: ${pipeline.p99AccV.toFixed(3)} g`,
                line: { color: "#ffb84d", dash: "dot" },
                hoverinfo: "skip",
              },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `P99 selle: ${pipeline.p99AccS.toFixed(3)} g`,
                line: { color: "#2f8cff", dash: "dot" },
                hoverinfo: "skip",
              },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `th_a final: ${pipeline.th_a.toFixed(3)} g`,
                line: { color: "#8ef4af", width: 2 },
                hoverinfo: "skip",
              },
            ]}
            layout={{
              ...baseLayout,
              title: `Graph 1A — Distribution acc (th_a=${pipeline.th_a.toFixed(3)} g)`,
              barmode: "overlay",
              xaxis: { title: "acc_mag (g)", gridcolor: "#2a3042" },
              shapes: [
                { type: "line", x0: pipeline.p99AccV, x1: pipeline.p99AccV, y0: 0, y1: 1, yref: "paper", line: { color: "#ffb84d", dash: "dot" } },
                { type: "line", x0: pipeline.p99AccS, x1: pipeline.p99AccS, y0: 0, y1: 1, yref: "paper", line: { color: "#2f8cff", dash: "dot" } },
                { type: "line", x0: pipeline.th_a, x1: pipeline.th_a, y0: 0, y1: 1, yref: "paper", line: { color: "#8ef4af", width: 2 } },
              ],
            }}
            style={{ width: "100%" }}
            config={{ displaylogo: false, responsive: true }}
          />
          <Plot
            data={[
              { x: pipeline.gyroV, type: "histogram", opacity: 0.55, name: "veste" },
              { x: pipeline.gyroS, type: "histogram", opacity: 0.55, name: "selle" },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `P99 veste: ${pipeline.p99GyroV.toFixed(3)} dps`,
                line: { color: "#ffd166", dash: "dot" },
                hoverinfo: "skip",
              },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `P99 selle: ${pipeline.p99GyroS.toFixed(3)} dps`,
                line: { color: "#7dc3ff", dash: "dot" },
                hoverinfo: "skip",
              },
              {
                x: [null],
                y: [null],
                type: "scatter",
                mode: "lines",
                name: `th_g final: ${pipeline.th_g.toFixed(3)} dps`,
                line: { color: "#8ef4af", width: 2 },
                hoverinfo: "skip",
              },
            ]}
            layout={{
              ...baseLayout,
              title: `Graph 1B — Distribution gyro (th_g=${pipeline.th_g.toFixed(3)} dps)`,
              barmode: "overlay",
              xaxis: { title: "gyro_mag (dps)", gridcolor: "#2a3042" },
              shapes: [
                { type: "line", x0: pipeline.p99GyroV, x1: pipeline.p99GyroV, y0: 0, y1: 1, yref: "paper", line: { color: "#ffd166", dash: "dot" } },
                { type: "line", x0: pipeline.p99GyroS, x1: pipeline.p99GyroS, y0: 0, y1: 1, yref: "paper", line: { color: "#7dc3ff", dash: "dot" } },
                { type: "line", x0: pipeline.th_g, x1: pipeline.th_g, y0: 0, y1: 1, yref: "paper", line: { color: "#8ef4af", width: 2 } },
              ],
            }}
            style={{ width: "100%" }}
            config={{ displaylogo: false, responsive: true }}
          />
        </div>
      );
    }

    if (step === 2) {
      return (
        <Plot
          data={[
            { x: t, y: pipeline.accCombined, name: "acc_mag max(veste,selle)", type: "scatter", mode: "lines", line: { color: "#8dd3ff" } },
            { x: t, y: pipeline.gyroCombined, name: "gyro_mag max(veste,selle)", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#ffd166" } },
            { x: t, y: t.map(() => pipeline.medium_acc), name: "medium_acc", type: "scatter", mode: "lines", line: { color: "#8ef4af", dash: "dash" } },
            { x: t, y: t.map(() => pipeline.hard_acc_both), name: "hard_acc", type: "scatter", mode: "lines", line: { color: "#5dd39e", dash: "dot" } },
            { x: t, y: t.map(() => pipeline.medium_rot), name: "medium_rot", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#ff8fab", dash: "dash" } },
            { x: t, y: t.map(() => pipeline.hard_rot), name: "hard_rot", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#f94144", dash: "dot" } },
          ]}
          layout={{ ...baseLayout, title: "Graph 2 — Timelines + thresholds medium/hard", yaxis: { title: "acc (g)", gridcolor: "#2a3042" }, yaxis2: { title: "gyro (dps)", overlaying: "y", side: "right" } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    if (step === 3) {
      const riskySegments = buildSegments(pipeline.is_risky, pipeline.times);
      return (
        <Plot
          data={[
            { x: t, y: pipeline.riskyCandidate.map((v) => (v ? 1 : 0)), name: "candidate", type: "scatter", mode: "lines", line: { color: "#6c757d", width: 1 } },
            { x: t, y: pipeline.is_risky.map((v) => (v ? 1 : 0)), name: "is_risky", type: "scatter", mode: "lines", line: { color: "#f9844a", width: 2 } },
          ]}
          layout={{
            ...baseLayout,
            title: `Graph 3 — is_risky (events=${riskySegments.length})`,
            yaxis: { title: "flag", range: [-0.1, 1.1], gridcolor: "#2a3042" },
            shapes: riskySegments.map((seg) => ({
              type: "rect",
              xref: "x",
              yref: "paper",
              x0: toDate(seg.start),
              x1: toDate(seg.end),
              y0: 0,
              y1: 1,
              fillcolor: "rgba(249,132,74,0.15)",
              line: { width: 0 },
            })),
          }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    if (step === 4) {
      return (
        <Plot
          data={[
            { x: t, y: pipeline.deploy_rule_A.map((v) => (v ? 1 : 0)), name: "rule A", type: "scatter", mode: "lines", line: { color: "#ef476f" } },
            { x: t, y: pipeline.deploy_rule_B.map((v) => (v ? 1 : 0)), name: "rule B", type: "scatter", mode: "lines", line: { color: "#ffd166" } },
          ]}
          layout={{ ...baseLayout, title: "Graph 4 — Deploy rules A/B", yaxis: { title: "flag", range: [-0.1, 1.1], gridcolor: "#2a3042" } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    if (step === 5) {
      return (
        <Plot
          data={[
            { x: t, y: pipeline.tilt_0_9s, name: "tilt est. (0.9s)", type: "scatter", mode: "lines", line: { color: "#90be6d" } },
            { x: t, y: t.map(() => 130), name: "tilt seuil 130°", type: "scatter", mode: "lines", line: { color: "#f3722c", dash: "dash" } },
            { x: t, y: pipeline.tilt_rule.map((v) => (v ? 130 : 0)), name: "tilt_event", type: "scatter", mode: "lines", line: { color: "#f94144" } },
          ]}
          layout={{ ...baseLayout, title: "Graph 5 — Tilt vs temps + flag", yaxis: { title: "degrés", gridcolor: "#2a3042" } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    if (step === 6) {
      return (
        <Plot
          data={[
            { x: t, y: pipeline.corr_raw, name: "corr raw", type: "scatter", mode: "lines", line: { color: "#5fa8d3", width: 1 } },
            { x: t, y: pipeline.corr_smoothed, name: "corr smoothed", type: "scatter", mode: "lines", line: { color: "#48bfe3", width: 2 } },
            { x: t, y: t.map(() => 0.3), name: "together > 0.3", type: "scatter", mode: "lines", line: { color: "#8ef4af", dash: "dot" } },
            { x: t, y: t.map(() => 0.15), name: "separated < 0.15", type: "scatter", mode: "lines", line: { color: "#f8961e", dash: "dot" } },
            { x: t, y: pipeline.corr_drop_condition.map((v) => (v ? 1 : 0)), name: "corr_drop", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#ef476f" } },
          ]}
          layout={{ ...baseLayout, title: "Graph 6 — Corrélation glissante + phases + corr_drop", yaxis: { title: "corr", range: [-1, 1], gridcolor: "#2a3042" }, yaxis2: { title: "drop", overlaying: "y", side: "right", range: [-0.1, 1.1] } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />
      );
    }

    const yRisky = pipeline.is_risky.map((v) => (v ? 3 : 2.7));
    const yFall = pipeline.is_fall_candidate.map((v) => (v ? 2 : 1.7));
    const yDeploy = pipeline.deploy_flag.map((v) => (v ? 1 : 0.7));
    const yPhase = pipeline.phase.map((v) => (v === "together" ? 0 : -0.3));

    return (
      <div>
        <Plot
          data={[
            { x: t, y: yRisky, name: "is_risky", type: "scatter", mode: "lines", line: { color: "#f9844a", width: 2 } },
            { x: t, y: yFall, name: "fall_candidate", type: "scatter", mode: "lines", line: { color: "#ef476f", width: 2 } },
            { x: t, y: yDeploy, name: "deploy_flag", type: "scatter", mode: "lines", line: { color: "#90be6d", width: 2 } },
            { x: t, y: yPhase, name: "phase_state", type: "scatter", mode: "lines", line: { color: "#5fa8d3", width: 2 } },
          ]}
          layout={{ ...baseLayout, title: "Graph 7 — Timeline compacte des flags", yaxis: { tickvals: [3, 2, 1, 0], ticktext: ["risky", "fall", "deploy", "phase"], gridcolor: "#2a3042", range: [-0.6, 3.3] } }}
          style={{ width: "100%" }}
          config={{ displaylogo: false, responsive: true }}
        />

        <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px", marginTop: "10px" }}>
          <div style={{ marginBottom: "8px", color: "#8b95a7", fontSize: "12px" }}>Événements détectés</div>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", borderBottom: "1px solid #2a3042", padding: "6px" }}>Type</th>
                <th style={{ textAlign: "right", borderBottom: "1px solid #2a3042", padding: "6px" }}>Start (s)</th>
                <th style={{ textAlign: "right", borderBottom: "1px solid #2a3042", padding: "6px" }}>End (s)</th>
                <th style={{ textAlign: "right", borderBottom: "1px solid #2a3042", padding: "6px" }}>Durée (s)</th>
              </tr>
            </thead>
            <tbody>
              {pipeline.events.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ padding: "8px", color: "#8b95a7" }}>Aucun événement détecté</td>
                </tr>
              )}
              {pipeline.events.slice(0, 120).map((event, idx) => (
                <tr key={`${event.type}_${idx}`}>
                  <td style={{ padding: "6px", borderBottom: "1px solid #1a1f2e" }}>{event.type}</td>
                  <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #1a1f2e" }}>{event.start.toFixed(2)}</td>
                  <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #1a1f2e" }}>{event.end.toFixed(2)}</td>
                  <td style={{ padding: "6px", textAlign: "right", borderBottom: "1px solid #1a1f2e" }}>{event.duration.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px", padding: "12px", overflow: "auto", height: "100%" }}>
      <div style={{ display: "flex", gap: "20px", padding: "12px 20px", background: "#0f1419", borderRadius: "8px", alignItems: "end" }}>
        <div style={{ flex: 1 }}>
          <label style={{ display: "block", marginBottom: "6px", fontSize: "13px", color: "#8b95a7" }}>Sample (spider) — veste + selle</label>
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
        </div>

        <button
          type="button"
          onClick={handleLoad}
          disabled={!selectedUid || loading}
          style={{ padding: "8px 14px", borderRadius: "6px", border: "1px solid #2a3042", background: !selectedUid || loading ? "#1a1f2e" : "#2f8cff", color: "#e8edf8", cursor: !selectedUid || loading ? "not-allowed" : "pointer" }}
        >
          {loading ? "Chargement..." : "Charger"}
        </button>
      </div>

      {selectedSample && (
        <div style={{ padding: "10px 14px", borderRadius: "8px", background: "#0f1419", color: "#8b95a7", fontSize: "12px" }}>
          Sample: {selectedSample.displayName || selectedSample.baseName} | offset alignement selle: +{ALIGN_OFFSET} lignes
        </div>
      )}

      {pipeline && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: "8px" }}>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px" }}>th_a: <b>{pipeline.th_a.toFixed(3)}</b></div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px" }}>th_g: <b>{pipeline.th_g.toFixed(3)}</b></div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px" }}>medium_acc: <b>{pipeline.medium_acc.toFixed(3)}</b></div>
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "10px" }}>medium_rot: <b>{pipeline.medium_rot.toFixed(3)}</b></div>
        </div>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", padding: "10px", background: "#0f1419", borderRadius: "8px" }}>
        {steps.map((label, idx) => (
          <button
            key={label}
            type="button"
            onClick={() => setStep(idx)}
            disabled={!pipeline}
            style={{
              padding: "8px 10px",
              borderRadius: "6px",
              border: step === idx ? "1px solid #2f8cff" : "1px solid #2a3042",
              background: step === idx ? "#12304f" : "#1a1f2e",
              color: "#e8edf8",
              cursor: pipeline ? "pointer" : "not-allowed",
              opacity: pipeline ? 1 : 0.6,
              fontSize: "12px",
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px" }}>
        {renderGraphForStep()}
      </div>

      {error && <div style={{ color: "#ef476f", fontSize: "13px", padding: "0 4px" }}>{error}</div>}
    </div>
  );
}
