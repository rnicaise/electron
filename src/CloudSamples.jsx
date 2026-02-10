import { useEffect, useMemo, useState } from "react";

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("fr-FR");
};

export default function CloudSamples() {
  const [samples, setSamples] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [nameEdits, setNameEdits] = useState({});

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
            </div>
          );
        })}
      </div>
    </div>
  );
}
