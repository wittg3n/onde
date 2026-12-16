import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { markStartup } from "./lib/startup";
import { restoreListening } from "./stores/player";
import "./styles/desktop-interaction.css";

markStartup("react-entry");

// Suppress the WebView context menu without interfering with app controls.
document.addEventListener("contextmenu", (event) => {
  event.preventDefault();
});

// Launch local IPC before mounting React; do not await it or block the shell.
void restoreListening();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
