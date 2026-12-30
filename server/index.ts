// BREACHCAM server: Express (REST + static client) and ws (authoritative game) on one port.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { CONFIG } from './config.js';
import { openDatabase } from './db/index.js';
import { ProgressRepo } from './db/progressRepo.js';
import { Repo } from './db/repo.js';
import { LobbyManager } from './net/lobbyManager.js';
import { WsServer } from './net/wsServer.js';
import { createApi } from './rest/routes.js';

const db = openDatabase(CONFIG.dbPath);
const repo = new Repo(db);
const progress = new ProgressRepo(db);

const app = express();
app.disable('x-powered-by');
const httpServer = http.createServer(app);

let ws: WsServer;
const lobbies = new LobbyManager(repo, (playerId, msg) => ws.send(playerId, msg), progress);
ws = new WsServer(httpServer, repo, lobbies);

app.use('/api', createApi(repo, lobbies, () => ws.online, progress));
if (fs.existsSync(CONFIG.clientDir)) {
  app.use(express.static(CONFIG.clientDir, {
    setHeaders(res, file) {
      if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-store');
    },
  }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) res.sendFile(path.join(CONFIG.clientDir, 'index.html'));
    else next();
  });
}

httpServer.listen(CONFIG.port, CONFIG.host, () => {
  console.log(`[breachcam] http://${CONFIG.host === '0.0.0.0' ? 'localhost' : CONFIG.host}:${CONFIG.port}  db=${CONFIG.dbPath}`);
  console.log(`[breachcam] sim ${CONFIG.tickRate} Hz, snapshots ${CONFIG.snapRate} Hz, max ${CONFIG.maxPlayers} operators`);
});

// Sim tick (AI, timers) and snapshot broadcast.
setInterval(() => {
  const now = Date.now();
  lobbies.tick(now);
  for (const room of lobbies.rooms.values()) room.session?.tick(now);
}, 1000 / CONFIG.tickRate);
setInterval(() => {
  const now = Date.now();
  for (const room of lobbies.rooms.values()) room.session?.snapshot(now);
}, 1000 / CONFIG.snapRate);

function shutdown(): void {
  for (const room of lobbies.rooms.values()) room.session?.abort();
  ws.closeAll();
  httpServer.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
