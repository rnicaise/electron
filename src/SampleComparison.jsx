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

export default function SampleComparison() {
  const [samples, setSamples] = useState([]);
  const [leftSample, setLeftSample] = useState(null);
  const [rightSample, setRightSample] = useState(null);
  const [leftData, setLeftData] = useState(null);
  const [rightData, setRightData] = useState(null);
  const [leftVideoUrl, setLeftVideoUrl] = useState(null);
  const [rightVideoUrl, setRightVideoUrl] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);

  // Sélection des axes à afficher - séparés pour selle et cavalier, acc et gyro
  const [visibleAccTracesSaddle, setVisibleAccTracesSaddle] = useState({ ax: false, ay: false, az: false, magnitude: true });
  const [visibleAccTracesRider, setVisibleAccTracesRider] = useState({ ax: false, ay: false, az: false, magnitude: true });
  const [visibleGyroTracesSaddle, setVisibleGyroTracesSaddle] = useState({ gx: false, gy: false, gz: false, magnitude: true });
  const [visibleGyroTracesRider, setVisibleGyroTracesRider] = useState({ gx: false, gy: false, gz: false, magnitude: true });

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

  const handleTimeUpdate = (e, isLeft) => {
    const time = e.target.currentTime;
    setCurrentTime(time);
    if (isLeft && rightVideoRef.current) {
      if (Math.abs(rightVideoRef.current.currentTime - time) > 0.1) {
        rightVideoRef.current.currentTime = time;
      }
    } else if (!isLeft && leftVideoRef.current) {
      if (Math.abs(leftVideoRef.current.currentTime - time) > 0.1) {
        leftVideoRef.current.currentTime = time;
      }
    }
  };

  const handlePlay = (isLeft) => {
    if (isLeft && rightVideoRef.current) rightVideoRef.current.play();
    else if (!isLeft && leftVideoRef.current) leftVideoRef.current.play();
  };

  const handlePause = (isLeft) => {
    if (isLeft && rightVideoRef.current) rightVideoRef.current.pause();
    else if (!isLeft && leftVideoRef.current) leftVideoRef.current.pause();
  };

  // Convertir les secondes en dates pour l'affichage mm:ss
  const secondsToDate = (seconds) => new Date(seconds * 1000);

  // Créer les données des graphiques pour un sample
  const createAccPlotData = (sensorData, visibleTraces) => {
    if (!sensorData) return [];
    const traces = [];
    const timesAsDate = sensorData.times.map(secondsToDate);

    if (visibleTraces.ax) {
      traces.push({
        x: timesAsDate,
        y: sensorData.accX,
        name: "ax",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }
    if (visibleTraces.ay) {
      traces.push({
        x: timesAsDate,
        y: sensorData.accY,
        name: "ay",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }
    if (visibleTraces.az) {
      traces.push({
        x: timesAsDate,
        y: sensorData.accZ,
        name: "az",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }
    if (visibleTraces.magnitude) {
      traces.push({
        x: timesAsDate,
        y: sensorData.accMagnitude,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }
    return traces;
  };

  const createGyroPlotData = (sensorData, visibleTraces) => {
    if (!sensorData) return [];
    const traces = [];
    const timesAsDate = sensorData.times.map(secondsToDate);

    if (visibleTraces.gx) {
      traces.push({
        x: timesAsDate,
        y: sensorData.gyroX,
        name: "gx",
        mode: "lines",
        line: { color: "#fc5b3f", width: 1 },
      });
    }
    if (visibleTraces.gy) {
      traces.push({
        x: timesAsDate,
        y: sensorData.gyroY,
        name: "gy",
        mode: "lines",
        line: { color: "#8c7bff", width: 1 },
      });
    }
    if (visibleTraces.gz) {
      traces.push({
        x: timesAsDate,
        y: sensorData.gyroZ,
        name: "gz",
        mode: "lines",
        line: { color: "#2bbf6a", width: 1 },
      });
    }
    if (visibleTraces.magnitude) {
      traces.push({
        x: timesAsDate,
        y: sensorData.gyroMagnitude,
        name: "magnitude",
        mode: "lines",
        line: { color: "#ff4757", width: 1 },
      });
    }
    return traces;
  };

  // Données pour chaque graphique séparément (gauche/droite, selle/cavalier, acc/gyro)
  const leftAccSaddlePlotData = useMemo(() => createAccPlotData(leftData?.saddle, visibleAccTracesSaddle), [leftData, visibleAccTracesSaddle]);
  const leftAccRiderPlotData = useMemo(() => createAccPlotData(leftData?.rider, visibleAccTracesRider), [leftData, visibleAccTracesRider]);
  const leftGyroSaddlePlotData = useMemo(() => createGyroPlotData(leftData?.saddle, visibleGyroTracesSaddle), [leftData, visibleGyroTracesSaddle]);
  const leftGyroRiderPlotData = useMemo(() => createGyroPlotData(leftData?.rider, visibleGyroTracesRider), [leftData, visibleGyroTracesRider]);

  const rightAccSaddlePlotData = useMemo(() => createAccPlotData(rightData?.saddle, visibleAccTracesSaddle), [rightData, visibleAccTracesSaddle]);
  const rightAccRiderPlotData = useMemo(() => createAccPlotData(rightData?.rider, visibleAccTracesRider), [rightData, visibleAccTracesRider]);
  const rightGyroSaddlePlotData = useMemo(() => createGyroPlotData(rightData?.saddle, visibleGyroTracesSaddle), [rightData, visibleGyroTracesSaddle]);
  const rightGyroRiderPlotData = useMemo(() => createGyroPlotData(rightData?.rider, visibleGyroTracesRider), [rightData, visibleGyroTracesRider]);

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
    yaxis: { gridcolor: "#2a3042", color: "#e8edf8" },
    hovermode: "closest",
    showlegend: true,
    legend: { x: 1, xanchor: "right", y: 1, font: { size: 10 } },
  };

  // Composant pour les checkboxes d'accélération
  const AccCheckboxes = ({ traces, setTraces }) => (
    <div style={{ display: "flex", gap: "12px", fontSize: "12px" }}>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.ax} onChange={(e) => setTraces(prev => ({ ...prev, ax: e.target.checked }))} />
        <span style={{ color: "#fc5b3f" }}>ax</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.ay} onChange={(e) => setTraces(prev => ({ ...prev, ay: e.target.checked }))} />
        <span style={{ color: "#8c7bff" }}>ay</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.az} onChange={(e) => setTraces(prev => ({ ...prev, az: e.target.checked }))} />
        <span style={{ color: "#2bbf6a" }}>az</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.magnitude} onChange={(e) => setTraces(prev => ({ ...prev, magnitude: e.target.checked }))} />
        <span style={{ color: "#ff4757", fontWeight: "600" }}>magnitude</span>
      </label>
    </div>
  );

  // Composant pour les checkboxes de gyroscope
  const GyroCheckboxes = ({ traces, setTraces }) => (
    <div style={{ display: "flex", gap: "12px", fontSize: "12px" }}>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.gx} onChange={(e) => setTraces(prev => ({ ...prev, gx: e.target.checked }))} />
        <span style={{ color: "#fc5b3f" }}>gx</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.gy} onChange={(e) => setTraces(prev => ({ ...prev, gy: e.target.checked }))} />
        <span style={{ color: "#8c7bff" }}>gy</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.gz} onChange={(e) => setTraces(prev => ({ ...prev, gz: e.target.checked }))} />
        <span style={{ color: "#2bbf6a" }}>gz</span>
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
        <input type="checkbox" checked={traces.magnitude} onChange={(e) => setTraces(prev => ({ ...prev, magnitude: e.target.checked }))} />
        <span style={{ color: "#ff4757", fontWeight: "600" }}>magnitude</span>
      </label>
    </div>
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

      {/* Graphiques - deux colonnes gauche/droite, chacune avec 4 graphiques */}
      <div style={{ display: "flex", gap: "12px", flex: 1, minHeight: "2400px" }}>
        {/* Colonne GAUCHE - Sample Gauche */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
          <h3 style={{ margin: 0, fontSize: "14px", color: "#8b95a7", textAlign: "center" }}>Sample Gauche</h3>
          
          {/* Acc Selle Gauche */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Acc Selle (mg)</h4>
              <AccCheckboxes traces={visibleAccTracesSaddle} setTraces={setVisibleAccTracesSaddle} />
            </div>
            {leftData?.saddle ? (
              <Plot data={leftAccSaddlePlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Acc Cavalier Gauche */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Acc Cavalier (mg)</h4>
              <AccCheckboxes traces={visibleAccTracesRider} setTraces={setVisibleAccTracesRider} />
            </div>
            {leftData?.rider ? (
              <Plot data={leftAccRiderPlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Gyro Selle Gauche */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Gyro Selle (mdps)</h4>
              <GyroCheckboxes traces={visibleGyroTracesSaddle} setTraces={setVisibleGyroTracesSaddle} />
            </div>
            {leftData?.saddle ? (
              <Plot data={leftGyroSaddlePlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Gyro Cavalier Gauche */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Gyro Cavalier (mdps)</h4>
              <GyroCheckboxes traces={visibleGyroTracesRider} setTraces={setVisibleGyroTracesRider} />
            </div>
            {leftData?.rider ? (
              <Plot data={leftGyroRiderPlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>
        </div>

        {/* Colonne DROITE - Sample Droit */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: "8px" }}>
          <h3 style={{ margin: 0, fontSize: "14px", color: "#8b95a7", textAlign: "center" }}>Sample Droit</h3>
          
          {/* Acc Selle Droit */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Acc Selle (mg)</h4>
            </div>
            {rightData?.saddle ? (
              <Plot data={rightAccSaddlePlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Acc Cavalier Droit */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Acc Cavalier (mg)</h4>
            </div>
            {rightData?.rider ? (
              <Plot data={rightAccRiderPlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Gyro Selle Droit */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Gyro Selle (mdps)</h4>
            </div>
            {rightData?.saddle ? (
              <Plot data={rightGyroSaddlePlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>

          {/* Gyro Cavalier Droit */}
          <div style={{ background: "#0f1419", borderRadius: "8px", padding: "8px", flex: 1, display: "flex", flexDirection: "column" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "4px" }}>
              <h4 style={{ margin: 0, fontSize: "12px", color: "#e8edf8" }}>Gyro Cavalier (mdps)</h4>
            </div>
            {rightData?.rider ? (
              <Plot data={rightGyroRiderPlotData} layout={plotLayoutBase} config={{ displaylogo: false, responsive: true }} style={{ width: "100%", flex: 1 }} useResizeHandler plotly={Plotly} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", color: "#6b7280", fontSize: "12px" }}>Aucun sample</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
