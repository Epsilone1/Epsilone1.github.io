// Relais MQTT locaux pour les tests : N brokers aedes indépendants, chacun sur son port ws://.
//
//   node dev-broker.mjs                 -> ws://localhost:9101 et ws://localhost:9102
//   node dev-broker.mjs 9201 9202 9203  -> trois relais
//
// (Les relais publics utilisés en production ne sont pas joignables depuis tous les environnements
// de test ; ces relais locaux parlent le même protocole MQTT 3.1.1 sur WebSocket.)
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Aedes } from 'aedes';
import { WebSocketServer, createWebSocketStream } from 'ws';

export async function startBroker(port = 0, { host = '127.0.0.1' } = {}) {
  const broker = await Aedes.createBroker({ id: `test-${port || 'auto'}-${Math.random().toString(36).slice(2, 7)}` });
  const httpServer = http.createServer((req, res) => {
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('MQTT sur WebSocket uniquement\n');
  });
  // mqtt.js demande le sous-protocole « mqtt »
  const wss = new WebSocketServer({
    server: httpServer,
    handleProtocols: (protocols) => (protocols.has('mqtt') ? 'mqtt' : protocols.values().next().value ?? false),
  });
  const stats = { connections: 0, published: 0 };
  wss.on('connection', (socket, req) => {
    stats.connections++;
    const stream = createWebSocketStream(socket);
    stream.on('error', () => {}); // fermeture brutale d'un onglet, etc.
    broker.handle(stream, req);
  });
  broker.on('publish', (packet, client) => {
    if (client) stats.published++;
  });

  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, host, resolve);
  });
  const actualPort = httpServer.address().port;

  return {
    port: actualPort,
    url: `ws://localhost:${actualPort}`,
    broker,
    stats,
    async close() {
      for (const socket of wss.clients) socket.terminate();
      await new Promise((resolve) => wss.close(resolve));
      await new Promise((resolve) => httpServer.close(resolve));
      await new Promise((resolve) => broker.close(resolve));
    },
  };
}

// Lancement direct
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const ports = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
  if (!ports.length) ports.push(9101, 9102);
  const running = [];
  for (const port of ports) {
    const b = await startBroker(port);
    running.push(b);
    console.log(`relais de test : ${b.url}`);
  }
  const stop = async () => {
    await Promise.allSettled(running.map((b) => b.close()));
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
