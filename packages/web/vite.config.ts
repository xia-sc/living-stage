import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:4173" } },
  build: {
    outDir: "dist", emptyOutDir: true,
    // 首屏拆包：第三方库独立 chunk，主应用 chunk 控制在 500 kB 以下（工坊 / 编辑器已按需 lazy 加载）。
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "markdown", test: /node_modules[\\/](marked|dompurify)[\\/]/ },
          ],
        },
      },
    },
  },
});
