import { useCallback, useEffect, useMemo, useState } from "react";
import Plot from "react-plotly.js";

const formatDate = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("fr-FR");
};

const phaseLabelText = {
  pas: "Pas",
  trot: "Trot",
  galop: "Galop",
};

export default function CloudMotifs() {
  const [phaseFilter, setPhaseFilter] = useState("all");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [motifs, setMotifs] = useState([]);

  const loadMotifs = useCallback(async () => {
    if (!window.electronAPI?.cloudListPhaseMotifs) {
      setError("API cloudListPhaseMotifs indisponible.");
      return;
    }

    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const payload = phaseFilter === "all" ? {} : { phaseLabel: phaseFilter };
      const result = await window.electronAPI.cloudListPhaseMotifs(payload);
      if (!result?.success) {
        throw new Error(result?.error || "Impossible de lister les motifs.");
      }
      setMotifs(result.motifs || []);
    } catch (err) {
      setError(err.message || "Erreur lors du chargement des motifs.");
      setMotifs([]);
    } finally {
      setLoading(false);
    }
  }, [phaseFilter]);

  useEffect(() => {
    loadMotifs();
  }, [loadMotifs]);

  const handleDelete = async (motif) => {
    if (!motif?.id) return;
    if (!window.electronAPI?.cloudDeletePhaseMotif) {
      setError("Suppression indisponible.");
      return;
    }
    if (!confirm(`Supprimer ce motif ${motif.phase_label || ""} ?`)) return;

    setLoading(true);
    setError("");
    setSuccess("");
    try {
      const result = await window.electronAPI.cloudDeletePhaseMotif({ motifId: motif.id });
      if (!result?.success) {
        throw new Error(result?.error || "Impossible de supprimer le motif.");
      }
      await loadMotifs();
      setSuccess("Motif supprime.");
    } catch (err) {
      setError(err.message || "Erreur lors de la suppression.");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAll = async () => {
    const hasBulkDelete = !!window.electronAPI?.cloudDeleteAllPhaseMotifs;
    const hasSingleDelete = !!window.electronAPI?.cloudDeletePhaseMotif;
    if (!hasBulkDelete && !hasSingleDelete) {
      setError("Suppression globale indisponible.");
      return;
    }
    if (!confirm("Supprimer TOUS les motifs en ligne ? Cette action est irreversible.")) return;

    setLoading(true);
    setError("");
    setSuccess("");
    try {
      let deletedCount = 0;

      if (hasBulkDelete) {
        const result = await window.electronAPI.cloudDeleteAllPhaseMotifs();
        if (!result?.success) {
          throw new Error(result?.error || "Impossible de supprimer tous les motifs.");
        }
        deletedCount = result.count || 0;
      } else {
        for (const motif of motifs) {
          const result = await window.electronAPI.cloudDeletePhaseMotif({ motifId: motif.id });
          if (!result?.success) {
            throw new Error(result?.error || `Impossible de supprimer le motif ${motif.id}`);
          }
          deletedCount += 1;
        }
      }

      await loadMotifs();
      setSuccess(`Suppression terminee (${deletedCount} motifs).`);
    } catch (err) {
      setError(err.message || "Erreur lors de la suppression globale.");
    } finally {
      setLoading(false);
    }
  };

  const sortedMotifs = useMemo(() => {
    return [...motifs].sort((a, b) => {
      const occA = Number(a?.occurrence_count || 0);
      const occB = Number(b?.occurrence_count || 0);
      if (occB !== occA) return occB - occA;
      return String(b?.created_at || "").localeCompare(String(a?.created_at || ""));
    });
  }, [motifs]);

  return (
    <div className="cloud-samples">
      <div className="cloud-header">
        <div>
          <h1>Motifs en ligne</h1>
          <p className="subtitle">
            Bibliotheque de motifs STUMPY enregistres dans Supabase, avec filtre par phase et suppression.
          </p>
        </div>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          <select
            className="sample-select"
            value={phaseFilter}
            onChange={(event) => setPhaseFilter(event.target.value)}
            style={{ width: "170px" }}
          >
            <option value="all">Toutes phases</option>
            <option value="pas">Pas</option>
            <option value="trot">Trot</option>
            <option value="galop">Galop</option>
          </select>
          <button className="ghost" onClick={loadMotifs} disabled={loading}>
            {loading ? "Chargement..." : "Rafraichir"}
          </button>
          <button className="ghost danger" onClick={handleDeleteAll} disabled={loading || motifs.length === 0}>
            Supprimer tous
          </button>
        </div>
      </div>

      {error && <div className="error">❌ {error}</div>}
      {success && <div className="cloud-success">✅ {success}</div>}

      <div
        className="cloud-list"
        style={{
          gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))",
          alignItems: "start",
        }}
      >
        {sortedMotifs.length === 0 && !loading && (
          <div className="empty-state">Aucun motif en ligne.</div>
        )}

        {sortedMotifs.map((motif) => {
          const vector = Array.isArray(motif.motif_vector) ? motif.motif_vector : [];
          const x = vector.map((_, index) => index);
          return (
            <div key={motif.id} className="cloud-card">
              <div className="cloud-card-header">
                <div className="cloud-title">
                  <strong>
                    {phaseLabelText[motif.phase_label] || motif.phase_label || "Motif"}
                    {` · ${motif.axis || "x"}`}
                  </strong>
                  <span className="cloud-date">{formatDate(motif.created_at)}</span>
                </div>
                <div className="cloud-tags">
                  <span className="cloud-tag">m={motif.window_size ?? vector.length}</span>
                  <span className="cloud-tag">occ={motif.occurrence_count ?? 0}</span>
                </div>
              </div>

              <div className="cloud-metrics">
                <span className="cloud-metric">fmin: {Number.isFinite(motif.fmin) ? motif.fmin.toFixed(2) : "-"} Hz</span>
                <span className="cloud-metric">fmax: {Number.isFinite(motif.fmax) ? motif.fmax.toFixed(2) : "-"} Hz</span>
                <span className="cloud-metric">seuil: {Number.isFinite(motif.match_threshold) ? motif.match_threshold.toFixed(3) : "-"}</span>
                <span className="cloud-metric">source: {motif.source_sample || "-"}</span>
              </div>

              <div style={{ width: "100%" }}>
                <Plot
                  data={[
                    {
                      x,
                      y: vector,
                      type: "scatter",
                      mode: "lines",
                      line: { color: "#2f8cff", width: 2 },
                      name: "Motif",
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0f1419",
                    plot_bgcolor: "#0f1419",
                    font: { color: "#e8edf8", size: 11 },
                    margin: { l: 36, r: 10, t: 8, b: 28 },
                    height: 130,
                    showlegend: false,
                    xaxis: { title: "echantillons", gridcolor: "#2a3042" },
                    yaxis: { gridcolor: "#2a3042" },
                  }}
                  style={{ width: "100%" }}
                  config={{ displaylogo: false, responsive: true, displayModeBar: false }}
                />
              </div>

              <div className="cloud-actions" style={{ gridTemplateColumns: "1fr auto" }}>
                <div style={{ fontSize: "12px", color: "#8b95a7" }}>id: {motif.id}</div>
                <button
                  className="ghost danger"
                  onClick={() => handleDelete(motif)}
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
