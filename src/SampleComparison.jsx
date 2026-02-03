import { useState, useEffect, useRef, useMemo } from "react";
import Plot from "react-plotly.js";
import Plotly from "plotly.js-dist-min";
import Papa from "papaparse";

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

  // Charger la liste des samples au montage du composant
  useEffect(() => {
    async function loadSamples() {
      try {
        const sampleList = await window.electronAPI.listSamples();
        const completeSamples = sampleList.filter(s => s.csvSaddleFile && s.csvRiderFile);
        setSamples(completeSamples);
      } catch (error) {
        console.error("Erreur lors du chargement des samples:", error);
      }
    }
    loadSamples();
  }, []);

  // Parser les données CSV
  const parseCsvData = (rows) => {
    const times = [];
    const accX = [], accY = [], accZ = [];
    const gyroX = [], gyroY = [], gyroZ = [];

    rows.forEach((row) => {
      if (row.time !== undefined && row.time !== null) {
        times.push(row.time);
        accX.push(row.accX || row.ax || 0);
        accY.push(row.accY || row.ay || 0);
        accZ.push(row.accZ || row.az || 0);
        gyroX.push(row.gyroX || row.gx || 0);
        gyroY.push(row.gyroY || row.gy || 0);
        gyroZ.push(row.gyroZ || row.gz || 0);
      }
    });

    const accMagnitude = accX.map((ax, i) => Math.sqrt(ax ** 2 + accY[i] ** 2 + accZ[i] ** 2));
    const gyroMagnitude = gyroX.map((gx, i) => Math.sqrt(gx ** 2 + gyroY[i] ** 2 + gyroZ[i] ** 2));

    return { times, accX, accY, accZ, gyroX, gyroY, gyroZ, accMagnitude, gyroMagnitude };
  };

  // Charger les données d'un sample
  const loadSampleData = async (sample) => {
    if (!sample) return null;
    const data = { saddle: null, rider: null, video: null };

    if (sample.csvSaddleFile) {
      const csvText = await window.electronAPI.readFile(sample.csvSaddleFile);
      const parsed = Papa.parse(csvText, { header: true, dynamicTyping: true });
      data.saddle = parseCsvData(parsed.data);
    }

    if (sample.csvRiderFile) {
      const csvText = await window.electronAPI.readFile(sample.csvRiderFile);
      const parsed = Papa.parse(csvText, { header: true, dynamicTyping: true });
      data.rider = parseCsvData(parsed.data);
    }

    if (sample.videoFile) {
      data.video = await window.electronAPI.toMediaUrl(sample.videoFile);
    }

    return data;
  };

  const handleLeftSampleChange = async (e) => {
    const baseName = e.target.value;
    const sample = samples.find(s => s.baseName === baseName);
    setLeftSample(sample);
    if (sample) {
      const data = await loadSampleData(sample);
      setLeftData(data);
      setLeftVideoUrl(data.video);
    } else {
      setLeftData(null);
      setLeftVideoUrl(null);
    }
  };

  const handleRightSampleChange = async (e) => {
    const baseName = e.target.value;
    const sample = samples.find(s => s.baseName === baseName);
    setRightSample(sample);
    if (sample) {
      const data = await loadSampleData(sample);
      setRightData(data);
      setRightVideoUrl(data.video);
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
          <select value={leftSample?.baseName || ""} onChange={handleLeftSampleChange} style={selectStyle}>
            <option value="">-- Sélectionner un sample --</option>
            {samples.map(sample => (
              <option key={sample.baseName} value={sample.baseName}>
                {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.phaseType} ({sample.startTime?.toFixed(2)}s - {sample.endTime?.toFixed(2)}s)
              </option>
            ))}
          </select>
        </div>

        <div style={{ flex: 1 }}>
          <label style={{ display: "block", marginBottom: "6px", fontSize: "13px", color: "#8b95a7" }}>
            Sample Droit (trait pointillé)
          </label>
          <select value={rightSample?.baseName || ""} onChange={handleRightSampleChange} style={selectStyle}>
            <option value="">-- Sélectionner un sample --</option>
            {samples.map(sample => (
              <option key={sample.baseName} value={sample.baseName}>
                {sample.dateStr ? `${sample.dateStr} - ` : ''}{sample.phaseType} ({sample.startTime?.toFixed(2)}s - {sample.endTime?.toFixed(2)}s)
              </option>
            ))}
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
