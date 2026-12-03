import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { ServerResponse } from "node:http";

// Dev: web on 127.0.0.1:4400, /api proxied to the FastAPI backend on 127.0.0.1:8020.
// If the backend is not running, the proxy answers 204 + `x-risk-offline: 1` instead of a 5xx,
// so the browser console stays clean and src/api.ts switches to the typed mock layer.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "127.0.0.1",
    port: 4400,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8020",
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("error", (_err, _req, res) => {
            const r = res as ServerResponse;
            if (r && typeof r.writeHead === "function" && !r.headersSent) {
              r.writeHead(204, { "x-risk-offline": "1", "cache-control": "no-store" });
              r.end();
            }
          });
        },
      },
    },
  },
  preview: { host: "127.0.0.1", port: 4400, strictPort: true },
});
