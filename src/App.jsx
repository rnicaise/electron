import { useMemo, useRef, useState, useEffect } from 'react'
import Plot from 'react-plotly.js'
import Plotly from 'plotly.js-dist-min'
import Papa from 'papaparse'
import './App.css'

const formatTime = (seconds) => {
  if (!Number.isFinite(seconds)) return '--:--'
  const minutes = Math.floor(seconds / 60)
  const secs = seconds - minutes * 60
  return `${String(minutes).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}`
}

const median = (values) => {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid]
}

const resolveKey = (fields, candidates) => {
  if (!fields) return null
  return candidates.find((key) => fields.includes(key)) || null
}

const parseDateTimeMs = (dateText, timeText) => {
  if (!dateText || !timeText) return null
  const [day, month, year] = String(dateText).split('/')
  const [hms, msText] = String(timeText).split('.')
  const [hour, minute, second] = hms.split(':')
  const ms = Number(msText || 0)
  const dt = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour || 0),
    Number(minute || 0),
    Number(second || 0),
    Number.isNaN(ms) ? 0 : ms
  )
  return Number.isNaN(dt.getTime()) ? null : dt.getTime()
}

const parseCsv = (text) => {
  const parsed = Papa.parse(text, {
    header: true,
    skipEmptyLines: true
  })

  const fields = parsed.meta.fields || []
  const timestampKey = resolveKey(fields, ['timestamp'])
  const dateKey = resolveKey(fields, ['dd/mm/yyyy', 'date'])
  const timeKey = resolveKey(fields, ['hh:mm:ss.ms', 'time'])

  const accXKey = resolveKey(fields, ['acc_x_mg', 'IMU accX[mg]', 'accX[mg]'])
  const accYKey = resolveKey(fields, ['acc_y_mg', 'IMU accY[mg]', 'accY[mg]'])
  const accZKey = resolveKey(fields, ['acc_z_mg', 'accZ[mg]'])

  const gyroXKey = resolveKey(fields, ['gyro_x_mdps', 'gyroX[mdps]'])
  const gyroYKey = resolveKey(fields, ['gyro_y_mdps', 'gyroY[mdps]'])
  const gyroZKey = resolveKey(fields, ['gyro_z_mdps', 'gyroZ[mdps]'])

  const rawTimes = []
  const accX = []
  const accY = []
  const accZ = []
  const gyroX = []
  const gyroY = []
  const gyroZ = []

  parsed.data.forEach((row) => {
    let timeMs = null
    if (timestampKey && row[timestampKey] !== undefined && row[timestampKey] !== '') {
      const ts = Number(row[timestampKey])
      if (!Number.isNaN(ts)) {
        timeMs = ts
      }
    }

    if (timeMs === null && dateKey && timeKey) {
      timeMs = parseDateTimeMs(row[dateKey], row[timeKey])
    }

    if (timeMs === null) return

    rawTimes.push(timeMs)
    accX.push(accXKey ? Number(row[accXKey]) : null)
    accY.push(accYKey ? Number(row[accYKey]) : null)
    accZ.push(accZKey ? Number(row[accZKey]) : null)
    gyroX.push(gyroXKey ? Number(row[gyroXKey]) : null)
    gyroY.push(gyroYKey ? Number(row[gyroYKey]) : null)
    gyroZ.push(gyroZKey ? Number(row[gyroZKey]) : null)
  })

  if (!rawTimes.length) {
    return null
  }

  const t0 = rawTimes[0]
  const times = rawTimes.map((t) => (t - t0) / 1000)
  const diffs = times.slice(1).map((t, idx) => t - times[idx]).filter((t) => t > 0)
  const sampleRate = diffs.length ? 1 / median(diffs) : 0

  return {
    times,
    accX,
    accY,
    accZ,
    gyroX,
    gyroY,
    gyroZ,
    sampleRate
  }
}

const toSeconds = (value) => {
  if (value instanceof Date) return value.getTime() / 1000
  if (typeof value === 'number') return value
  const dt = new Date(value)
  return Number.isNaN(dt.getTime()) ? 0 : dt.getTime() / 1000
}

function App() {
  const videoRef = useRef(null)
  const [csvPath, setCsvPath] = useState('')
  const [videoPath, setVideoPath] = useState('')
  const [series, setSeries] = useState(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [note, setNote] = useState('')
  const [annotations, setAnnotations] = useState([])
  const [error, setError] = useState('')
  const [videoError, setVideoError] = useState('')
  const [videoOffset, setVideoOffset] = useState(0)

  const timesDate = useMemo(() => {
    if (!series) return []
    return series.times.map((t) => new Date(t * 1000))
  }, [series])

  const duration = useMemo(() => {
    if (!series) return 0
    return series.times[series.times.length - 1] || 0
  }, [series])

  const handleTimeUpdate = () => {
    if (!videoRef.current) return
    const videoTime = videoRef.current.currentTime || 0
    const csvTime = videoTime + videoOffset
    setCurrentTime(csvTime)
  }

  const seekTo = (csvTimeSeconds) => {
    if (!videoRef.current) return
    const videoTime = csvTimeSeconds - videoOffset
    const clamped = Math.max(0, Math.min(videoTime, duration))
    videoRef.current.currentTime = clamped
    setCurrentTime(csvTimeSeconds)
  }

  // Mise à jour du marqueur quand l'offset change
  useEffect(() => {
    if (!videoRef.current) return
    const videoTime = videoRef.current.currentTime || 0
    const csvTime = videoTime + videoOffset
    setCurrentTime(csvTime)
  }, [videoOffset])

  const loadCsv = async () => {
    setError('')
    const filePath = await window.electronAPI?.openCsv()
    if (!filePath) return
    const text = await window.electronAPI.readFile(filePath)
    const parsed = parseCsv(text)
    if (!parsed) {
      setError('Impossible de parser le CSV. Vérifie le format.')
      return
    }
    setCsvPath(filePath)
    setSeries(parsed)
    setCurrentTime(0)
    if (videoRef.current) {
      videoRef.current.currentTime = 0
    }
  }

  const loadVideo = async () => {
    setError('')
    setVideoError('')
    if (!window.electronAPI?.openVideo || !window.electronAPI?.toMediaUrl) {
      setVideoError('Electron API indisponible. Lance l’app via npm run electron:dev.')
      return
    }
    const filePath = await window.electronAPI.openVideo()
    if (!filePath) return
    console.log('[App] filePath:', filePath)
    const mediaUrl = await window.electronAPI.toMediaUrl(filePath)
    console.log('[App] mediaUrl:', mediaUrl)
    if (!mediaUrl) {
      setVideoError('Impossible de créer une URL vidéo.')
      return
    }
    setVideoPath(mediaUrl)
    setCurrentTime(0)
    if (videoRef.current) {
      videoRef.current.load()
    }
  }

  const addAnnotation = () => {
    if (!note.trim()) return
    const entry = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      time: currentTime,
      text: note.trim()
    }
    setAnnotations((prev) => [entry, ...prev])
    setNote('')
  }

  const accPlotData = useMemo(() => {
    if (!series) return []
    return [
      {
        x: timesDate,
        y: series.accX,
        name: 'ax',
        mode: 'lines',
        line: { color: '#2f8cff', width: 2 }
      },
      {
        x: timesDate,
        y: series.accY,
        name: 'ay',
        mode: 'lines',
        line: { color: '#00c2b2', width: 2 }
      },
      {
        x: timesDate,
        y: series.accZ,
        name: 'az',
        mode: 'lines',
        line: { color: '#f5b73b', width: 2 }
      }
    ]
  }, [series, timesDate])

  const gyroPlotData = useMemo(() => {
    if (!series) return []
    return [
      {
        x: timesDate,
        y: series.gyroX,
        name: 'gx',
        mode: 'lines',
        line: { color: '#fc5b3f', width: 2 }
      },
      {
        x: timesDate,
        y: series.gyroY,
        name: 'gy',
        mode: 'lines',
        line: { color: '#8c7bff', width: 2 }
      },
      {
        x: timesDate,
        y: series.gyroZ,
        name: 'gz',
        mode: 'lines',
        line: { color: '#2bbf6a', width: 2 }
      }
    ]
  }, [series, timesDate])

  const markerShape = useMemo(() => {
    const markerX = new Date(currentTime * 1000)
    return {
      type: 'line',
      x0: markerX,
      x1: markerX,
      y0: 0,
      y1: 1,
      yref: 'paper',
      line: { color: '#ff4d4f', width: 1.5, dash: 'dot' }
    }
  }, [currentTime])

  const plotLayoutBase = useMemo(() => {
    return {
      margin: { l: 50, r: 20, t: 36, b: 40 },
      paper_bgcolor: 'rgba(0,0,0,0)',
      plot_bgcolor: 'rgba(8,13,20,0.85)',
      xaxis: {
        type: 'date',
        tickformat: '%M:%S',
        title: 'Temps (mm:ss)',
        gridcolor: 'rgba(255,255,255,0.08)',
        color: '#cdd6e5'
      },
      yaxis: {
        gridcolor: 'rgba(255,255,255,0.08)',
        color: '#cdd6e5'
      },
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'right',
        x: 1,
        font: { color: '#cdd6e5' }
      }
    }
  }, [])

  const onPlotClick = (event) => {
    const point = event?.points?.[0]
    if (!point) return
    seekTo(toSeconds(point.x))
  }

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <p className="eyebrow">Freejump Motion Lab</p>
          <h1>Analyse synchronisée</h1>
          <p className="subtitle">Vidéo + IMU synchronisées, clic direct pour explorer les moments clés.</p>
        </div>
        <div className="stat-grid">
          <div className="stat">
            <span>Durée</span>
            <strong>{formatTime(duration)}</strong>
          </div>
          <div className="stat">
            <span>Échantillonnage</span>
            <strong>{series ? `${series.sampleRate.toFixed(1)} Hz` : '—'}</strong>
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
            <button className="primary" onClick={loadCsv}>Charger un CSV</button>
            <button className="ghost" onClick={loadVideo}>Charger une vidéo</button>
            <div className="meta">
              <p><span>CSV:</span> {csvPath ? csvPath.split('/').pop() : '—'}</p>
              <p><span>Vidéo:</span> {videoPath ? videoPath.split('/').pop() : '—'}</p>
              {videoPath && <p className="mono">{videoPath}</p>}
            </div>
            {error && <div className="error">{error}</div>}
          </div>

          <div className="panel-section">
            <h2>Synchronisation</h2>
            <p style={{ fontSize: '13px', color: '#8b95a7', marginBottom: '12px' }}>
              Ajuste le décalage si la vidéo et les données ne sont pas alignées.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <button 
                className="ghost" 
                onClick={() => setVideoOffset(prev => prev - 0.1)}
                style={{ padding: '6px 12px' }}
              >
                − 0.1s
              </button>
              <button 
                className="ghost" 
                onClick={() => setVideoOffset(prev => prev - 1)}
                style={{ padding: '6px 12px' }}
              >
                − 1s
              </button>
              <div style={{ 
                flex: 1, 
                textAlign: 'center', 
                fontWeight: 'bold',
                fontSize: '15px',
                color: videoOffset === 0 ? '#8b95a7' : '#2f8cff'
              }}>
                {videoOffset >= 0 ? '+' : ''}{videoOffset.toFixed(1)}s
              </div>
              <button 
                className="ghost" 
                onClick={() => setVideoOffset(prev => prev + 1)}
                style={{ padding: '6px 12px' }}
              >
                + 1s
              </button>
              <button 
                className="ghost" 
                onClick={() => setVideoOffset(prev => prev + 0.1)}
                style={{ padding: '6px 12px' }}
              >
                + 0.1s
              </button>
            </div>
            <button 
              className="ghost" 
              onClick={() => setVideoOffset(0)}
              style={{ width: '100%', marginTop: '8px', fontSize: '12px' }}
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
              <button className="primary" onClick={addAnnotation}>Ajouter à {formatTime(currentTime)}</button>
            </div>
            <div className="annotation-list">
              {annotations.length === 0 && <p className="muted">Aucune annotation pour l'instant.</p>}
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
          <section className="video-card">
            <div className="video-shell">
              <video
                ref={videoRef}
                src={videoPath || undefined}
                controls
                onTimeUpdate={handleTimeUpdate}
                onError={() => setVideoError('Impossible de lire la vidéo. Vérifie le format ou le chemin.')}
              />
            </div>
            <div className="video-footer">
              <p>Astuce: clique sur un point dans les graphes pour repositionner la lecture.</p>
              <button className="ghost" onClick={() => seekTo(0)}>Retour au début</button>
            </div>
            {videoError && <div className="error">{videoError}</div>}
          </section>

          <section className="plot-card">
            <div className="plot-header">
              <h3>Accélération (mg)</h3>
              <span>Marqueur rouge = temps vidéo</span>
            </div>
            <Plot
              data={accPlotData}
              layout={{
                ...plotLayoutBase,
                title: { text: 'Accélérations', font: { color: '#e8edf8', size: 16 } },
                shapes: [markerShape]
              }}
              config={{ displaylogo: false, responsive: true }}
              onClick={onPlotClick}
              style={{ width: '100%', height: '320px' }}
              useResizeHandler
              plotly={Plotly}
            />
          </section>

          <section className="plot-card">
            <div className="plot-header">
              <h3>Gyroscope (mdps)</h3>
              <span>Synchronisé sur le même temps</span>
            </div>
            <Plot
              data={gyroPlotData}
              layout={{
                ...plotLayoutBase,
                title: { text: 'Gyroscopes', font: { color: '#e8edf8', size: 16 } },
                shapes: [markerShape]
              }}
              config={{ displaylogo: false, responsive: true }}
              onClick={onPlotClick}
              style={{ width: '100%', height: '320px' }}
              useResizeHandler
              plotly={Plotly}
            />
          </section>
        </main>
      </div>
    </div>
  )
}

export default App
