// Minimal backend-equivalent WebSocket relay for the mini game. It only
// provides transport + the room directory + the WAITING/PAUSED/PLAYING
// adjudication; game behaviour stays in the client's shared NetAuthority.
// Run: node tools/net-server.js [port]
const http = require('http');
const crypto = require('crypto');
const path = require('path');
const { NetAuthority, WIRE } = require(path.join(__dirname, '../js/net.js'));

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function sendFrame(socket, text) {
  const data = Buffer.from(text, 'utf8');
  let head;
  if (data.length < 126) {
    head = Buffer.alloc(2);
    head[1] = data.length;
  } else if (data.length < 65536) {
    head = Buffer.alloc(4);
    head[1] = 126;
    head.writeUInt16BE(data.length, 2);
  } else {
    head = Buffer.alloc(10);
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(data.length), 2);
  }
  head[0] = 0x81; // FIN + text
  try { socket.write(Buffer.concat([head, data])); } catch (e) { /* closed */ }
}

function createNetServer(port) {
  const clients = new Map();
  let nextId = 1;
  const authority = new NetAuthority({
    send: (id, frame) => {
      const c = clients.get(id);
      if (c) sendFrame(c.socket, JSON.stringify(frame));
    },
    close: (id) => {
      const c = clients.get(id);
      if (c) { try { c.socket.end(); } catch (e) { /* closed */ } }
    },
    now: () => Date.now(),
  });

  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: authority.roomList().length }));
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const id = nextId++;
    const client = { id, socket, buffer: Buffer.alloc(0) };
    clients.set(id, client);
    socket.on('data', (chunk) => {
      client.buffer = Buffer.concat([client.buffer, chunk]);
      parseFrames(client);
    });
    socket.on('close', () => { clients.delete(id); authority.disconnect(id); });
    socket.on('error', () => { clients.delete(id); authority.disconnect(id); });
  });

  function parseFrames(client) {
    let b = client.buffer;
    while (b.length >= 2) {
      const opcode = b[0] & 0x0f;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const masked = (b[1] & 0x80) !== 0;
      const mask = masked ? b.slice(off, off + 4) : null;
      if (masked) off += 4;
      if (b.length < off + len) return;
      const payload = Buffer.from(b.slice(off, off + len));
      if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
      client.buffer = b.slice(off + len);
      b = client.buffer;
      if (opcode === 0x8) { try { client.socket.end(); } catch (e) { /* closed */ } return; }
      if (opcode === 0x9) { sendFrame(client.socket, ''); continue; } // pong (text-equivalent)
      if (opcode !== 0x1) continue;
      try { authority.onMessage(client.id, JSON.parse(payload.toString('utf8'))); }
      catch (e) { /* malformed frame is dropped as a whole */ }
    }
  }

  const tickTimer = setInterval(() => authority.tick(), WIRE.TICK_MS);
  const lifecycleTimer = setInterval(() => authority.checkLifecycle(Date.now()), 1000);
  return {
    server, authority, clients,
    listen: (p) => server.listen(p === undefined ? port : p),
    stop: () => {
      clearInterval(tickTimer);
      clearInterval(lifecycleTimer);
      server.close();
    },
  };
}

if (require.main === module) {
  const port = Number(process.argv[2]) || 8090;
  const s = createNetServer(port);
  s.listen(port);
  console.log(`DSF WebSocket room relay listening on ws://localhost:${port}`);
}

module.exports = { createNetServer, sendFrame };
