import { useState } from "react";
import PhaseIdentification from "./PhaseIdentification";
import SampleComparison from "./SampleComparison";
import CloudSamples from "./CloudSamples";
import CloudMotifs from "./CloudMotifs";
import AlogoDetection from "./AlogoDetection";
import AnalyseAdhoc from "./AnalyseAdhoc";
import freejumpLogo from "./assets/logo.svg";
import "./App.css";

function App() {
  const [activeTab, setActiveTab] = useState("phases");

  return (
    <div className="app-container">
      <div className="app-tabs">
        <div className="brand-block" style={{ padding: "0 20px 0 16px", gap: "10px", alignItems: "center", flexShrink: 0 }}>
          <img
            src={freejumpLogo}
            alt="Freejump"
            className="brand-logo"
            style={{ width: "28px" }}
            draggable={false}
          />
          <span style={{ fontSize: "0.8rem", fontWeight: 600, color: "var(--accent-soft)", textTransform: "uppercase", letterSpacing: "0.15em", whiteSpace: "nowrap" }}>Freejump Motion Lab</span>
        </div>
        <button
          className={`app-tab ${activeTab === "phases" ? "active" : ""}`}
          onClick={() => setActiveTab("phases")}
        >
          Identification des phases
        </button>
        <button
          className={`app-tab ${activeTab === "comparison" ? "active" : ""}`}
          onClick={() => setActiveTab("comparison")}
        >
          Comparaison d'échantillons
        </button>
        <button
          className={`app-tab ${activeTab === "alogo" ? "active" : ""}`}
          onClick={() => setActiveTab("alogo")}
        >
          Détection ALOGO
        </button>
        <button
          className={`app-tab ${activeTab === "adhoc" ? "active" : ""}`}
          onClick={() => setActiveTab("adhoc")}
        >
          Analyse ad hoc
        </button>
        <div className="app-tabs-spacer" />
        <button
          className={`app-tab ${activeTab === "cloud" ? "active" : ""}`}
          onClick={() => setActiveTab("cloud")}
        >
          Echantillons en ligne
        </button>
        <button
          className={`app-tab ${activeTab === "motifs" ? "active" : ""}`}
          onClick={() => setActiveTab("motifs")}
        >
          Motifs en ligne
        </button>
      </div>

      <div className="app-tab-content">
        {activeTab === "phases" && <PhaseIdentification />}
        {activeTab === "comparison" && <SampleComparison />}
        {activeTab === "alogo" && <AlogoDetection />}
        {activeTab === "adhoc" && <AnalyseAdhoc />}
        {activeTab === "cloud" && <CloudSamples />}
        {activeTab === "motifs" && <CloudMotifs />}
      </div>
    </div>
  );
}

export default App;
