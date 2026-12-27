import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// web 是前端根目录；开发时 /api 代理到 server（HOB_PORT，默认 30148）
export default defineConfig({
  root: "web",
  plugins: [react()],
  // 预打包依赖用 es2022：@novnc/novnc 顶层有 await，默认目标（chrome87 等）编不过
  optimizeDeps: { esbuildOptions: { target: "es2022" } },
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
    target: "es2022",
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/react/") || id.includes("/node_modules/react-dom/") || id.includes("/node_modules/scheduler/")) return "react-vendor";
          if (id.includes("/node_modules/highlight.js/")) return "highlight";
          if (id.includes("/node_modules/katex/")) return "katex";
          if (id.includes("/node_modules/mermaid/")) return "mermaid";
          if (id.includes("/node_modules/marked")) return "marked";
        },
      },
    },
  },
  server: {
    port: Number(process.env.HOB_WEB_PORT ?? 5173),
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${process.env.HOB_PORT ?? 30148}`,
        changeOrigin: true,
        ws: true,
        // changeOrigin 把 Host 改成了后端地址，WebSocket 升级的同源校验要拿浏览器看到的 host 比 Origin
        configure: (proxy) => proxy.on("proxyReqWs", (proxyReq, req) => { if (req.headers.host) proxyReq.setHeader("x-forwarded-host", req.headers.host); }),
      },
    },
  },
});
