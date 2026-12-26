import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createPrimusApiHandler } from "./server/api";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "aegis-primus-api",
      configureServer(server) {
        const handler = createPrimusApiHandler();
        server.middlewares.use(async (req, res, next) => {
          if (req.url && req.url.startsWith("/api/")) {
            await handler(req, res);
            return;
          }
          next();
        });
      },
    },
  ],
  server: {
    port: 5191,
  },
});
