import { useMemo, useRef, useState, useEffect } from "react";
import Plot from "react-plotly.js";
import Plotly from "plotly.js-dist-min";
import Papa from "papaparse";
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

  // Trier par timestamp (important pour les fichiers AQTech non triés)
  dataPoints.sort((a, b) => a.timeMs - b.timeMs);

  const rawTimes = dataPoints.map((d) => d.timeMs);
  const accX = dataPoints.map((d) => d.accX);
  const accY = dataPoints.map((d) => d.accY);
  const accZ = dataPoints.map((d) => d.accZ);
  const gyroX = dataPoints.map((d) => d.gyroX);
  const gyroY = dataPoints.map((d) => d.gyroY);
  const gyroZ = dataPoints.map((d) => d.gyroZ);

  const t0 = rawTimes[0];

  // Format normal: timestamp en millisecondes
  const times = rawTimes.map((t) => (t - t0) / 1000);

  const diffs = times
    .slice(1)
    .map((t, idx) => t - times[idx])
    .filter((t) => t > 0);
  const sampleRate = diffs.length ? 1 / median(diffs) : 0;

  // Calcul de la magnitude totale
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

function App() {
  const videoRef = useRef(null);
  const [csvPath, setCsvPath] = useState("");
  const [csvPath2, setCsvPath2] = useState("");
  const [videoPath, setVideoPath] = useState("");
  const [series, setSeries] = useState(null);
  const [series2, setSeries2] = useState(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [note, setNote] = useState("");
  const [annotations, setAnnotations] = useState([]);
  const [annotations2, setAnnotations2] = useState([]);
  const [error, setError] = useState("");
  const [videoError, setVideoError] = useState("");
  const [videoOffset, setVideoOffset] = useState(0);
  const [videoOffset2, setVideoOffset2] = useState(0);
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
    return series2.times.map((t) => new Date(t * 1000));
  }, [series2]);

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

  // Mise à jour du marqueur quand l'offset change
  useEffect(() => {
    if (!videoRef.current) return;
    const videoTime = videoRef.current.currentTime || 0;
    const csvTime = videoTime + videoOffset;
    setCurrentTime(csvTime);
  }, [videoOffset]);

  // Sauvegarde automatique des annotations et de l'offset pour CSV 1
  useEffect(() => {
    if (!csvPath) return;
    const annotationsPath = csvPath.replace(/\.csv$/i, ".json");
    const data = {
      offset: videoOffset,
      annotations: annotations,
    };
    window.electronAPI?.writeJsonFile(annotationsPath, data);
  }, [annotations, videoOffset, csvPath]);

  // Sauvegarde automatique des annotations et de l'offset pour CSV 2
  useEffect(() => {
    if (!csvPath2) return;
    const annotationsPath = csvPath2.replace(/\.csv$/i, ".json");
    const data = {
      offset: videoOffset2,
      annotations: annotations2,
    };
    window.electronAPI?.writeJsonFile(annotationsPath, data);
  }, [annotations2, videoOffset2, csvPath2]);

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
    if (videoRef.current) {
      videoRef.current.currentTime = 0;
    }

    // Charger les annotations et l'offset associés
    const annotationsPath = filePath.replace(/\.csv$/i, ".json");
    const savedData = await window.electronAPI?.readJsonFile(annotationsPath);
    if (savedData) {
      // Nouveau format avec offset
      if (savedData.annotations && Array.isArray(savedData.annotations)) {
        setAnnotations(savedData.annotations);
        setVideoOffset(savedData.offset || 0);
      }
      // Ancien format (compatibilité)
      else if (Array.isArray(savedData)) {
        setAnnotations(savedData);
        setVideoOffset(0);
      }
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

    // Charger les annotations et l'offset associés
    const annotationsPath = filePath.replace(/\.csv$/i, ".json");
    const savedData = await window.electronAPI?.readJsonFile(annotationsPath);
    if (savedData) {
      // Nouveau format avec offset
      if (savedData.annotations && Array.isArray(savedData.annotations)) {
        setAnnotations2(savedData.annotations);
        setVideoOffset2(savedData.offset || 0);
      }
      // Ancien format (compatibilité)
      else if (Array.isArray(savedData)) {
        setAnnotations2(savedData);
        setVideoOffset2(0);
      }
    } else {
      setAnnotations2([]);
      setVideoOffset2(0);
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

  const addAnnotation = () => {
    if (!note.trim()) return;
    const entry = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      time: currentTime,
      text: note.trim(),
    };
    setAnnotations((prev) => [entry, ...prev]);
    setNote("");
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
      if (targetTime >= times[times.length - 1]) return values[values.length - 1];
      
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
      const m2 = interpolate(t1, series2.times, series2.magnitude);
      
      mag1.push(m1);
      mag2Aligned.push(m2);
      timesAligned.push(t1);
    }
    
    return { mag1, mag2Aligned, timesAligned };
  }, [series, series2]);

  // Données de différence (optimisé)
  const differenceData = useMemo(() => {
    if (!alignedData || !series) return [];
    
    return alignedData.timesAligned.map((t, i) => 
      alignedData.mag1[i] - alignedData.mag2Aligned[i]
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
        <div>
          <p className="eyebrow">Freejump Motion Lab</p>
          <h1>Analyse synchronisée</h1>
          <p className="subtitle">
            Vidéo + IMU synchronisées, clic direct pour explorer les moments
            clés.
          </p>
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
                onClick={loadCsv2}
                style={{ width: "100%" }}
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

          <div className="panel-section">
            <h2>Annotations</h2>
            <div className="annotation-form">
              <textarea
                value={note}
                placeholder="Décris ce que tu observes..."
                onChange={(event) => setNote(event.target.value)}
              />
              <button className="primary" onClick={addAnnotation}>
                Ajouter à {formatTime(currentTime)}
              </button>
            </div>
            <div className="annotation-list">
              {annotations.length === 0 && (
                <p className="muted">Aucune annotation pour l'instant.</p>
              )}
              {annotations.map((entry) => (
                <button
                  key={entry.id}
                  className="annotation-item"
                  onClick={() => seekTo(entry.time)}
                >
                  <span>{formatTime(entry.time)}</span>
                  <strong>{entry.text}</strong>
                </button>
              ))}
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
                    shapes: [markerShape],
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
                    shapes: [markerShape],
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
                          x: alignedData?.timesAligned.map(t => new Date(t * 1000)) || [],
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
                            Math.max(...(alignedData?.mag1 || [0]), ...(alignedData?.mag2Aligned || [0])),
                          ],
                          y: [
                            0,
                            Math.max(...(alignedData?.mag1 || [0]), ...(alignedData?.mag2Aligned || [0])),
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
                        shapes: [markerShape],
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
                        shapes: [markerShape],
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
                        shapes: [markerShape],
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
                        shapes: [markerShape],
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
                    shapes: [markerShape],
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
                    shapes: [markerShape],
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
