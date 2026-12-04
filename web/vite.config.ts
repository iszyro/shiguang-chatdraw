import { defineConfig } from "vite";
export default defineConfig({
  server: {
    proxy: {
      "/api": {
        target: process.env.API_PROXY_TARGET || "http://127.0.0.1:28080",
        changeOrigin: false,
      },
      "/healthz": {
        target: process.env.API_PROXY_TARGET || "http://127.0.0.1:28080",
        changeOrigin: false,
      },
    },
  },
});
