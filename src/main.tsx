import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@fontsource/ibm-plex-sans/latin-400.css";
import "@fontsource/ibm-plex-sans/latin-500.css";
import "@fontsource/ibm-plex-sans/latin-600.css";
import "@fontsource/ibm-plex-sans/latin-600-italic.css";
import "@fontsource/ibm-plex-sans/latin-700.css";
import App from "./App";
import { AuthGate } from "./Auth";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode><AuthGate><BrowserRouter><App /></BrowserRouter></AuthGate></React.StrictMode>
);
