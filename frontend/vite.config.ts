import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import type { Plugin } from "vite";

// Only the app's compiled scripts, styles and static entry document belong in
// the offline shell. Never derive the manifest from requests made by a user.
function offlineShell(): Plugin {
  return {
    name: "carepath-offline-shell",
    apply: "build",
    enforce: "post",
    generateBundle: {
      order: "post",
      handler(_, bundle) {
        const files: Record<string, string> = {};
        for (const name of Object.keys(bundle).sort()) {
          if (name !== "index.html" && !/^assets\/[\w.-]+\.(js|css)$/.test(name)) continue;
          const entry = bundle[name];
          const bytes = entry.type === "chunk" ? entry.code : entry.source;
          files[`/${name}`] = "sha256-" + createHash("sha256").update(bytes).digest("base64");
        }
        if (!files["/index.html"]) this.error("Missing static app entry for offline shell");
        const worker = readFileSync(new URL("./offline-worker.js", import.meta.url), "utf8");
        const manifest = JSON.stringify(files);
        const version = createHash("sha256").update(worker).update(manifest).digest("hex").slice(0, 20);
        this.emitFile({
          type: "asset", fileName: "carepath-sw.js",
          source: `const version = "${version}";\nconst files = ${manifest};\n${worker}`,
        });
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "API_PROXY_TARGET");
  const apiTarget = env.API_PROXY_TARGET || "http://127.0.0.1:8000";

  return {
    plugins: [offlineShell()],
    server: {
      proxy: {
        "^/api/v1(?:/|$)": {
          target: apiTarget,
          // The API checks the original browser origin on session writes.
          changeOrigin: false,
        },
      },
    },
  };
});
