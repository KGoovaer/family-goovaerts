// Entry point: HTTP server on PORT, data in DATA_DIR (family.db; optional family.json seeds the roster).

import { createServer } from "node:http";
import { Store } from "./db.ts";
import { createApp, integrationsFromEnv } from "./app.ts";

const PORT = Number(process.env.PORT ?? 8080);
const DATA_DIR = process.env.DATA_DIR ?? "/data";

const store = new Store(DATA_DIR);
const integrations = integrationsFromEnv();
const server = createServer(createApp(store, integrations));

server.listen(PORT, () => {
  const on = Object.entries(integrations).filter(([k, v]) => k !== "weather" && v).map(([k]) => k);
  console.log(`family-goovaerts listening on :${PORT} (data: ${DATA_DIR}, integrations: ${on.join(", ") || "none, demo data"})`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close();
    store.db.close();
    process.exit(0);
  });
}
