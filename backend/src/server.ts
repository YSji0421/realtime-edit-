import { createServer } from "node:http";
import { createRequire } from "node:module";
import express from "express";
import cors from "cors";
import { WebSocketServer } from "ws";
import { env } from "./config/env.js";
import { connectMongo } from "./db/mongo.js";
import { persistence } from "./yjs/persistence.js";
import documentsRouter from "./routes/documents.js";
import snapshotsRouter from "./routes/snapshots.js";

const require = createRequire(import.meta.url);
const { setupWSConnection, setPersistence } = require("y-websocket/bin/utils");

async function main() {
  await connectMongo();
  setPersistence(persistence);

  const app = express();
  app.use(cors({ origin: env.CORS_ORIGIN }));
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.use("/api/documents", documentsRouter);
  app.use("/api", snapshotsRouter);

  const server = createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  wss.on("connection", (ws, req) => {
    setupWSConnection(ws, req);
  });

  server.on("upgrade", (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  server.listen(env.PORT, () => {
    console.log(`Server listening on :${env.PORT}`);
  });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
