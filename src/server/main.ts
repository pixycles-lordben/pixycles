import { loadConfig } from "./config.js";
import { createGameServer } from "./server.js";

const cfg = loadConfig();
const server = await createGameServer(cfg);
console.log(`PIXYCLES-Server läuft auf Port ${server.port} (WebSocket: /ws, ${cfg.game.tickRate} Ticks/s)`);
if (server.metricsPort !== null) console.log(`Statistik auf Port ${server.metricsPort} (/metrics)`);

const shutdown = () => {
  console.log("Server wird beendet …");
  server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
