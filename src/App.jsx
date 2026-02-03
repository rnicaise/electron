import { useState } from "react";
import PhaseIdentification from "./PhaseIdentification";
import SampleComparison from "./SampleComparison";
import "./App.css";

function App() {
  const [activeTab, setActiveTab] = useState("phases");

  return (
    <div className="app-container">
      <div className="app-tabs">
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
      </div>

      <div className="app-tab-content">
        {activeTab === "phases" && <PhaseIdentification />}
        {activeTab === "comparison" && <SampleComparison />}
      </div>
    </div>
  );
}

export default App;
