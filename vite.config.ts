import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// NOX_BREAK_URL and CONTEXT are read at build time and baked into the page.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  define: {
    __NOX_BREAK_URL__: JSON.stringify(process.env.NOX_BREAK_URL ?? ""),
    __NOX_BUILD_CONTEXT__: JSON.stringify(process.env.CONTEXT ?? "dev"),
  },
  build: { target: "es2022", sourcemap: false },
});
