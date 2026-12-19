const express = require('express'), http = require('http'), { WebSocketServer } = require('ws');
const app = express(); app.use(express.static(__dirname + '/public'));
const server = http.createServer(app);
app.get('/salas', (req, res) => res.json([...rooms].filter(([, r]) => r.pub && r.phase === 'lobby' && r.players.size < 6).map(([c, r]) => ({ c, n: r.players.size, h: r.players.get(r.host)?.name || 'Sala' }))));
const wss = new WebSocketServer({ server, maxPayload: 512 });
const W = 42, L = 63, GW = 14, GH = 10, BR = 2, CR = 1.6, DT = 1 / 60, rooms = new Map();
let nextId = 1;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function spawn(p, i) {
  const side = p.team ? 1 : -1;
  Object.assign(p, { x: (i - 1) * 12, y: 0, z: side * 36, sg: 0, ss: 0, vx: 0, vy: 0, vz: 0, a: p.team ? Math.PI : 0, boost: 50, air: 0 });
}
function kickoff(r) {
  r.ball = { x: 0, y: BR, z: 0, vx: 0, vy: 0, vz: 0 };
  const n = [0, 0]; r.players.forEach(p => spawn(p, n[p.team]++));
}
function step(r) {
  const b = r.ball;
  if (r.phase !== 'play') {
    if (r.phase !== 'lobby' && (r.pre -= DT) <= 0) { if (r.phase === 'vs') { r.phase = 'count'; r.pre = 3; } else r.phase = 'play'; }
    return;
  }
  if (r.pause > 0) { if ((r.pause -= DT) <= 0) { if (r.time <= 0) { r.score = [0, 0]; r.time = 300; r.phase = 'vs'; r.pre = 3; } kickoff(r); } return; }
  if ((r.time -= DT) <= 0) { r.time = 0; r.pause = 6; return; }
  const ps = [...r.players.values()];
  for (const p of ps) {
    const k = p.input, fx = Math.sin(p.a), fz = Math.cos(p.a), air = p.y > 0, ex = t => Math.exp(-t * DT);
    p.sg += (k.gas - p.sg) * Math.min(1, 7 * DT); p.ss += (k.steer - p.ss) * Math.min(1, 9 * DT);
    let f = p.vx * fx + p.vz * fz, s = p.vx * fz - p.vz * fx;
    const boosting = k.boost && p.boost > 0; p.bo = boosting;
    if (!air) {
      f += p.sg * 34 * DT; s *= ex(boosting ? 4 : 7); f *= ex(0.4 + 1.4 * (1 - Math.abs(p.sg)));
      p.a -= p.ss * 2.9 / (1 + Math.abs(f) / 28) * DT * clamp(f / 8, -1, 1);
      if (k.jump && !p.held) p.vy = 13;
    } else p.a -= p.ss * 1.2 * DT;
    p.held = k.jump;
    if (boosting) { f += 45 * DT; p.boost -= 30 * DT; } else p.boost = Math.min(100, p.boost + 8 * DT);
    f = clamp(f, -18, boosting || f > 28 ? 45 : 28);
    p.vx = fx * f + fz * s; p.vz = fz * f - fx * s; p.vy -= 30 * DT;
    const tx = p.x + p.vx * DT, tz = p.z + p.vz * DT, nx = clamp(tx, -W + CR, W - CR), nz = clamp(tz, -L + CR, L - CR);
    if (nx !== tx) p.vx *= -0.25; if (nz !== tz) p.vz *= -0.25;
    p.x = nx; p.z = nz;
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
  const drag = Math.exp(-(b.y <= BR + 0.05 ? 0.5 : 0.15) * DT); b.vx *= drag; b.vz *= drag;
  for (const p of ps) {
    const dx = b.x - p.x, dy = b.y - (p.y + 1), dz = b.z - p.z, d = Math.hypot(dx, dy, dz) || 0.01;
    if (d >= BR + CR) continue;
    const nx = dx / d, ny = dy / d, nz = dz / d;
    b.x += nx * (BR + CR - d); b.y += ny * (BR + CR - d); b.z += nz * (BR + CR - d);
    const v = (b.vx - p.vx) * nx + (b.vy - p.vy) * ny + (b.vz - p.vz) * nz;
    if (v < 0) { const j = -1.5 * v; b.vx += nx * j; b.vy += ny * j + clamp(-v * 0.1, 0.5, 3.5); b.vz += nz * j; }
  }
  if (b.y < BR) { b.y = BR; if (Math.abs(b.vy) > 2.5) { b.vy *= -0.62; b.vx *= 0.97; b.vz *= 0.97; } else b.vy = 0; }
  if (b.y > 30) { b.y = 30; b.vy = -Math.abs(b.vy); }
  if (Math.abs(b.x) > W - BR) { b.x = Math.sign(b.x) * (W - BR); b.vx *= -0.72; }
  const mouth = Math.abs(b.x) < GW && b.y < GH;
  if (!mouth && Math.abs(b.z) > L - BR) { b.z = Math.sign(b.z) * (L - BR); b.vz *= -0.72; }
  if (Math.abs(b.z) > L + BR) { r.score[b.z > 0 ? 0 : 1]++; r.pause = 3; }
}
function addPlayer(r, o) {
  const id = nextId++, ps = [...r.players.values()], blue = ps.filter(p => !p.team).length;
  const p = { id, team: blue <= ps.length - blue ? 0 : 1, input: { gas: 0, steer: 0 }, ...o };
  spawn(p, ps.filter(q => q.team === p.team).length); r.players.set(id, p); return p;
}
function think(r) {
  const b = r.ball, bots = [...r.players.values()].filter(p => p.bot);
  for (const p of bots) {
    const dir = p.team ? -1 : 1, dist = o => Math.hypot(b.x - o.x, b.z - o.z);
    const gx = -b.x, gz = dir * L - b.z, g = Math.hypot(gx, gz) || 1;
    let tx = b.x - gx / g * 1.5, tz = b.z - gz / g * 1.5;
    if (bots.some(o => o !== p && o.team === p.team && dist(o) < dist(p))) { tx = b.x / 2; tz = (b.z - dir * L) / 2; }
    else if ((b.z - p.z) * dir < 0) { tz -= dir * 7; tx += p.x < b.x ? -5 : 5; }
    const want = Math.atan2(tx - p.x, tz - p.z), diff = Math.atan2(Math.sin(want - p.a), Math.cos(want - p.a));
    p.input = { gas: 0.75, steer: clamp(-diff * 2, -1, 1), boost: Math.abs(diff) < 0.15 && dist(p) > 25, jump: b.y > 4 && dist(p) < 5 };
  }
}
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
wss.on('connection', (ws, req) => {
  ws.on('error', () => {});
  const q = new URL(req.url, 'http://x').searchParams, mode = q.get('modo');
  const num = (k, max) => clamp(parseInt(q.get(k)) || 0, 0, max);
  let code = (q.get('codigo') || '').toUpperCase().slice(0, 5), r;
  if (mode === 'unir') {
    r = rooms.get(code);
    if (!r || r.bots) return ws.close(4001, 'no existe');
  } else {
    do code = Array.from({ length: 5 }, () => ABC[Math.random() * ABC.length | 0]).join(''); while (rooms.has(code));
    r = { players: new Map(), score: [0, 0], time: 300, pause: 0, bots: mode === 'bots', phase: mode === 'bots' ? 'vs' : 'lobby', pre: 3, pub: q.get('publica') === '1' }; kickoff(r); rooms.set(code, r);
  }
  if (r.players.size >= 6) return ws.close(4000, 'llena');
  const p = addPlayer(r, { ws, name: (q.get('nombre') || 'Piloto').slice(0, 12), c: num('color', 9), m: num('modelo', 2), w: num('rueda', 5), d: num('franja', 6), t: num('estela', 5) });
  if (!r.host) r.host = p.id;
  if (r.bots) {
    for (let i = 1; i < (num('n', 3) || 1) * 2; i++) addPlayer(r, { bot: true, name: 'Bot ' + i, c: i * 3 % 10, m: i % 3, w: i % 6, d: i % 7, t: i % 6 });
    kickoff(r);
  }
  ws.send(JSON.stringify({ id: p.id, code, bots: r.bots }));
  ws.on('message', m => {
    try { const k = JSON.parse(m); if (k.start) { if (r.phase === 'lobby' && p.id === r.host) { r.phase = 'vs'; r.pre = 3; r.score = [0, 0]; r.time = 300; kickoff(r); } return; } p.input = { gas: clamp(+k.gas || 0, -1, 1), steer: clamp(+k.steer || 0, -1, 1), boost: !!k.boost, jump: !!k.jump }; } catch {}
  });
  ws.on('close', () => { r.players.delete(p.id); if (r.host === p.id) r.host = [...r.players.values()].find(o => o.ws)?.id; if (![...r.players.values()].some(o => o.ws)) rooms.delete(code); });
});
let tick = 0;
setInterval(() => {
  tick++;
  for (const r of rooms.values()) {
    if (r.phase === 'play') think(r); step(r);
    if (tick % 2) continue;
    const msg = JSON.stringify({ b: r.ball, s: r.score, t: r.time, g: r.pause > 0, ph: r.phase, cd: Math.ceil(Math.max(r.pre, 0)), h: r.host, p: [...r.players.values()].map(({ id, name, team, c, m, w, d, t, bo, x, y, z, a, boost, ss, vx, vy, vz }) => ({ id, name, team, c, m, w, d, t, bo, x, y, z, a, boost, ss, vx, vy, vz })) }, (k, v) => typeof v === 'number' ? Math.round(v * 100) / 100 : v);
    r.players.forEach(p => p.ws?.readyState === 1 && p.ws.send(msg));
  }
}, 1000 / 60);
server.listen(process.env.PORT || 3000, () => console.log('Turbo Balón en marcha'));
