import { loadConfig } from "./config.js";
import { createGameServer } from "./server.js";

const cfg = loadConfig();
const server = await createGameServer(cfg);
console.log(`PIXYCLES server running on port ${server.port} (WebSocket: /ws, ${cfg.game.tickRate} ticks/s)`);
if (server.metricsPort !== null) console.log(`Metrics on port ${server.metricsPort} (/metrics)`);

const shutdown = () => {
  console.log("Shutting down server …");
  server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
