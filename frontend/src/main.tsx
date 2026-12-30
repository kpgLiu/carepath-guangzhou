import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing application root.");
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (import.meta.env.PROD && window.isSecureContext && "serviceWorker" in navigator) {
  // Registration is optional. Storage restrictions must not block an online visit.
  void navigator.serviceWorker.register("/carepath-sw.js", { updateViaCache: "none" }).catch(() => {});
}
