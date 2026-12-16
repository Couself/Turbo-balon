const express = require('express'), http = require('http'), { WebSocketServer } = require('ws');
const app = express(); app.use(express.static(__dirname + '/public'));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, maxPayload: 512 });
const W = 30, L = 45, GW = 10, GH = 8, BR = 2, CR = 1.6, DT = 1 / 60, rooms = new Map();
let nextId = 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function spawn(p, i) {
  const side = p.team ? 1 : -1;
  Object.assign(p, { x: (i - 1) * 9, y: 0, z: side * 25, vx: 0, vy: 0, vz: 0, a: p.team ? Math.PI : 0, boost: 50, air: 0 });
}
function kickoff(r) {
  r.ball = { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0 };
  const n = [0, 0]; r.players.forEach(p => spawn(p, n[p.team]++));
}
function step(r) {
  const b = r.ball;
  if (r.pause > 0) { if ((r.pause -= DT) <= 0) { if (r.time <= 0) { r.score = [0, 0]; r.time = 300; } kickoff(r); } return; }
  if ((r.time -= DT) <= 0) { r.time = 0; r.pause = 6; return; }
  const ps = [...r.players.values()];
  for (const p of ps) {
    const k = p.input, fx = Math.sin(p.a), fz = Math.cos(p.a);
    let f = p.vx * fx + p.vz * fz, s = p.vx * fz - p.vz * fx;
    const boosting = k.boost && p.boost > 0;
    if (p.y === 0) {
      f += k.gas * 35 * DT; s *= 0.88; f *= 0.99;
      p.a -= k.steer * 2.6 * DT * clamp(f / 12, -1, 1);
      if (k.jump && !p.held) p.vy = 13;
    }
    p.held = k.jump;
    if (boosting) { f += 45 * DT; p.boost -= 30 * DT; } else p.boost = Math.min(100, p.boost + 8 * DT);
    f = clamp(f, -18, boosting || f > 28 ? 45 : 28);
    p.vx = fx * f + fz * s; p.vz = fz * f - fx * s; p.vy -= 30 * DT;
    p.x = clamp(p.x + p.vx * DT, -W + CR, W - CR); p.z = clamp(p.z + p.vz * DT, -L + CR, L - CR);
    p.y += p.vy * DT; if (p.y <= 0) { p.y = 0; p.vy = 0; }
  }
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const p = ps[i], q = ps[j], dx = q.x - p.x, dy = q.y - p.y, dz = q.z - p.z, d = Math.hypot(dx, dy, dz) || 0.01;
    if (d < CR * 2) {
      const nx = dx / d, nz = dz / d, push = (CR * 2 - d) / 2, v = (p.vx - q.vx) * nx + (p.vz - q.vz) * nz;
      p.x -= nx * push; p.z -= nz * push; q.x += nx * push; q.z += nz * push;
      if (v > 0) { p.vx -= nx * v; p.vz -= nz * v; q.vx += nx * v; q.vz += nz * v; }
    }
  }
  b.vy -= 22 * DT; b.x += b.vx * DT; b.y += b.vy * DT; b.z += b.vz * DT;
  b.vx *= 0.996; b.vz *= 0.996;
  for (const p of ps) {
    const dx = b.x - p.x, dy = b.y - (p.y + 1), dz = b.z - p.z, d = Math.hypot(dx, dy, dz) || 0.01;
    if (d >= BR + CR) continue;
    const nx = dx / d, ny = dy / d, nz = dz / d;
    b.x += nx * (BR + CR - d); b.y += ny * (BR + CR - d); b.z += nz * (BR + CR - d);
    const v = (b.vx - p.vx) * nx + (b.vy - p.vy) * ny + (b.vz - p.vz) * nz;
    if (v < 0) { const j = -1.6 * v; b.vx += nx * j; b.vy += ny * j + 2; b.vz += nz * j; }
  }
  if (b.y < BR) { b.y = BR; b.vy = Math.abs(b.vy) > 2 ? -b.vy * 0.7 : 0; }
  if (b.y > 25) { b.y = 25; b.vy = -Math.abs(b.vy); }
  if (Math.abs(b.x) > W - BR) { b.x = Math.sign(b.x) * (W - BR); b.vx *= -0.8; }
  const mouth = Math.abs(b.x) < GW && b.y < GH;
  if (!mouth && Math.abs(b.z) > L - BR) { b.z = Math.sign(b.z) * (L - BR); b.vz *= -0.8; }
  if (Math.abs(b.z) > L + BR) { r.score[b.z > 0 ? 0 : 1]++; r.pause = 3; }
}
wss.on('connection', (ws, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const code = (q.get('sala') || 'publica').slice(0, 20);
  let r = rooms.get(code);
  if (!r) { r = { players: new Map(), score: [0, 0], time: 300, pause: 0 }; kickoff(r); rooms.set(code, r); }
  if (r.players.size >= 6) return ws.close(4000, 'llena');
  const id = nextId++, blue = [...r.players.values()].filter(p => !p.team).length;
  const p = { id, ws, name: (q.get('nombre') || 'Piloto').slice(0, 12), team: blue <= r.players.size - blue ? 0 : 1, input: { gas: 0, steer: 0 } };
  spawn(p, [...r.players.values()].filter(o => o.team === p.team).length); r.players.set(id, p);
  ws.send(JSON.stringify({ id }));
  ws.on('message', m => {
    try { const k = JSON.parse(m); p.input = { gas: clamp(+k.gas || 0, -1, 1), steer: clamp(+k.steer || 0, -1, 1), boost: !!k.boost, jump: !!k.jump }; } catch {}
  });
  ws.on('error', () => {});
  ws.on('close', () => { r.players.delete(id); if (!r.players.size) rooms.delete(code); });
});
let tick = 0;
setInterval(() => {
  tick++;
  for (const r of rooms.values()) {
    step(r);
    if (tick % 2) continue;
    const msg = JSON.stringify({ b: r.ball, s: r.score, t: r.time, g: r.pause > 0, p: [...r.players.values()].map(({ id, name, team, x, y, z, a, boost }) => ({ id, name, team, x, y, z, a, boost })) });
    r.players.forEach(p => p.ws.readyState === 1 && p.ws.send(msg));
  }
}, 1000 / 60);
server.listen(process.env.PORT || 3000, () => console.log('Turbo Balón en marcha'));
