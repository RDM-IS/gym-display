import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import TestBanner from "./components/TestBanner";
import SessionBanner from "./components/SessionBanner";
import "./styles/base.css";
import "./styles/workout.css";
import "./styles/logger.css";
import "./styles/status-page.css";
import "./styles/flow.css";
import "./styles/week.css";
import "./styles/status2.css";
import "./styles/status3.css";
import "./styles/music.css";
import "./styles/circuit.css";
import "./styles/prep.css";
import "./styles/row-circuit.css";
import "./styles/session.css";
import "./styles/rings.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

createRoot(root).render(
  <StrictMode>
    <TestBanner />
    <SessionBanner />
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
