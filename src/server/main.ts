import { loadConfig } from "./config.js";
import { createGameServer } from "./server.js";

const cfg = loadConfig();
const server = await createGameServer(cfg);
console.log(`PIXELCYCLES-Server läuft auf Port ${server.port} (WebSocket: /ws, ${cfg.game.tickRate} Ticks/s)`);

const shutdown = () => {
  console.log("Server wird beendet …");
  server.close().then(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
