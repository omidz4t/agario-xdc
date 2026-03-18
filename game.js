/* =================================================================
   Agar.xdc — P2P agar.io for webxdc
   No server. All game logic runs locally, synced via realtime channel.
   ================================================================= */
(() => {
"use strict";

// ─── Config ───
const WORLD_W = 3000, WORLD_H = 3000;
const FOOD_COUNT = 200;
const BASE_RADIUS = 20;
const BASE_SPEED = 3.5;
const SEND_HZ = 20;           // position updates per second
const LERP_SPEED = 0.12;
const FOOD_RADIUS = 5;
const FOOD_MASS = 1;
const EAT_OVERLAP = 0.5;      // overlap ratio to eat

// ─── Silly names ───
const ADJ = ["Zippy","Funky","Fuzzy","Sassy","Wobbly","Sneaky","Bouncy","Spicy","Turbo","Cosmic","Mega","Tiny","Soggy","Rapid"];
const NOUN = ["Walrus","Pickle","Muffin","Noodle","Penguin","Taco","Banana","Waffle","Potato","Cactus","Llama","Donut","Squid","Burrito"];
function sillyName(s){let h=0;for(let i=0;i<s.length;i++)h=((h<<7)-h+s.charCodeAt(i))|0;h=Math.abs(h);return ADJ[h%ADJ.length]+" "+NOUN[(h>>8)%NOUN.length]}

// ─── Colors ───
const PALETTE = [
  "#FF6B6B","#FF8E53","#FECA57","#48DBFB","#7C5CFC",
  "#FF6EB4","#00D2BF","#A29BFE","#55E6C1","#74B9FF",
];

// ─── Seeded RNG for deterministic food ───
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
const foodRng = mulberry32(42);

// ─── Generate food (deterministic, same on all clients) ───
let foods = [];
function initFood() {
  foods = [];
  for (let i = 0; i < FOOD_COUNT; i++) {
    foods.push({
      id: i,
      x: foodRng() * WORLD_W,
      y: foodRng() * WORLD_H,
      hue: Math.floor(foodRng() * 360),
      alive: true,
    });
  }
}
initFood();

// ─── State ───
const me = {
  addr: null, name: "", color: "#FF6B6B",
  x: 0, y: 0, mass: 10, alive: false,
  targetX: 0, targetY: 0,
};
const peers = {};  // addr → { name, color, x, y, mass, rx, ry, rmass, alive, lastSeen }
let channel = null;
let gameStarted = false;

// ─── DOM ───
const $startMenu = document.getElementById("start-menu");
const $gameScreen = document.getElementById("game-screen");
const $deathOvl = document.getElementById("death-overlay");
const $colorRow = document.getElementById("color-row");
const $playBtn = document.getElementById("play-btn");
const $respawnBtn = document.getElementById("respawn-btn");
const $lbList = document.getElementById("lb-list");
const $scoreVal = document.getElementById("score-val");
const cvs = document.getElementById("game-canvas");
const ctx = cvs.getContext("2d");
let W = 0, H = 0, dpr = 1;

// ─── Color picker ───
PALETTE.forEach((c, i) => {
  const el = document.createElement("div");
  el.className = "color-dot" + (i === 0 ? " sel" : "");
  el.style.background = c;
  el.style.setProperty("--c", c);
  el.onclick = () => {
    document.querySelectorAll(".color-dot").forEach(d => d.classList.remove("sel"));
    el.classList.add("sel");
    me.color = c;
  };
  $colorRow.appendChild(el);
});

// ─── Helpers ───
function massToRadius(m) { return BASE_RADIUS + Math.sqrt(m) * 3; }
function speed(m) { return BASE_SPEED * Math.pow(m, -0.08); }

// ─── Start / Respawn ───
$playBtn.onclick = startPlaying;
$respawnBtn.onclick = respawn;

function startPlaying() {
  me.addr = window.webxdc.selfAddr;
  me.name = window.webxdc.selfName || sillyName(me.addr);

  // Announce join
  window.webxdc.sendUpdate({ payload: { type:"join", addr:me.addr, name:me.name, color:me.color }}, "");

  if (window.webxdc.joinRealtimeChannel && !channel) {
    channel = window.webxdc.joinRealtimeChannel();
    channel.setListener(onRT);
  }

  $startMenu.classList.remove("active");
  $gameScreen.classList.add("active");
  gameStarted = true;
  spawn();
  initCanvas();
  requestAnimationFrame(loop);
  setInterval(sendState, 1000 / SEND_HZ);
  setInterval(updateLeaderboard, 1000);
  setInterval(cleanPeers, 3000);
}

function spawn() {
  me.x = 200 + Math.random() * (WORLD_W - 400);
  me.y = 200 + Math.random() * (WORLD_H - 400);
  me.mass = 10;
  me.alive = true;
  me.targetX = me.x;
  me.targetY = me.y;
  $deathOvl.classList.add("hidden");
}

function respawn() {
  spawn();
}

function die() {
  me.alive = false;
  $deathOvl.classList.remove("hidden");
}

// ─── Persistent join updates ───
window.webxdc.setUpdateListener((u) => {
  const p = u.payload;
  if (!p || p.type !== "join") return;
  if (p.addr === me.addr) return;
  if (!peers[p.addr]) {
    peers[p.addr] = { name:p.name, color:p.color, x:WORLD_W/2, y:WORLD_H/2, mass:10,
      rx:WORLD_W/2, ry:WORLD_H/2, rmass:10, alive:true, lastSeen:Date.now() };
  } else {
    peers[p.addr].name = p.name;
    peers[p.addr].color = p.color;
  }
}, 0);

// ─── Realtime ───
function onRT(data) {
  try {
    const msg = JSON.parse(new TextDecoder().decode(data));
    if (msg.t === "s") {  // state
      const addr = msg.a;
      if (addr === me.addr) return;
      if (!peers[addr]) {
        peers[addr] = { name:msg.n||sillyName(addr), color:msg.c||"#888",
          x:msg.x, y:msg.y, mass:msg.m,
          rx:msg.x, ry:msg.y, rmass:msg.m,
          alive:msg.al !== false, lastSeen:Date.now() };
      } else {
        const p = peers[addr];
        p.rx = msg.x; p.ry = msg.y; p.rmass = msg.m;
        p.alive = msg.al !== false;
        p.name = msg.n || p.name;
        p.color = msg.c || p.color;
        p.lastSeen = Date.now();
      }
    }
    if (msg.t === "ate") {  // someone ate food
      const ids = msg.f;  // array of food ids
      if (ids) ids.forEach(id => { if (foods[id]) foods[id].alive = false; });
    }
    if (msg.t === "kill") { // someone ate me
      if (msg.v === me.addr && me.alive) {
        die();
      }
    }
  } catch(_){}
}

function sendState() {
  if (!channel || !gameStarted) return;
  const msg = { t:"s", a:me.addr, n:me.name, c:me.color,
    x:Math.round(me.x), y:Math.round(me.y), m:Math.round(me.mass), al:me.alive };
  try { channel.send(new TextEncoder().encode(JSON.stringify(msg))); } catch(_){}
}

function sendAteFood(ids) {
  if (!channel) return;
  try { channel.send(new TextEncoder().encode(JSON.stringify({t:"ate",a:me.addr,f:ids}))); } catch(_){}
}

function sendKill(victimAddr) {
  if (!channel) return;
  try { channel.send(new TextEncoder().encode(JSON.stringify({t:"kill",a:me.addr,v:victimAddr}))); } catch(_){}
}

// ─── Canvas ───
function initCanvas() {
  resize();
  window.addEventListener("resize", resize);
  cvs.addEventListener("mousemove", onMouse, false);
  cvs.addEventListener("touchmove", onTouch, { passive: false });
  cvs.addEventListener("touchstart", onTouch, { passive: false });
}

function resize() {
  dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight;
  cvs.width = W * dpr; cvs.height = H * dpr;
  cvs.style.width = W + "px"; cvs.style.height = H + "px";
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function onMouse(e) {
  if (!me.alive) return;
  me.targetX = me.x + (e.clientX - W / 2);
  me.targetY = me.y + (e.clientY - H / 2);
}
function onTouch(e) {
  e.preventDefault();
  if (!me.alive || !e.touches[0]) return;
  me.targetX = me.x + (e.touches[0].clientX - W / 2);
  me.targetY = me.y + (e.touches[0].clientY - H / 2);
}

// ─── Game loop ───
function loop() {
  update();
  draw();
  requestAnimationFrame(loop);
}

function update() {
  if (!me.alive) return;

  // Move toward target
  const dx = me.targetX - me.x;
  const dy = me.targetY - me.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  if (dist > 1) {
    const s = speed(me.mass);
    const mx = (dx / dist) * s;
    const my = (dy / dist) * s;
    me.x += mx;
    me.y += my;
  }

  // Clamp to world
  const r = massToRadius(me.mass);
  me.x = Math.max(r, Math.min(WORLD_W - r, me.x));
  me.y = Math.max(r, Math.min(WORLD_H - r, me.y));

  // Eat food
  const eaten = [];
  for (const f of foods) {
    if (!f.alive) continue;
    const fd = Math.sqrt((f.x - me.x) ** 2 + (f.y - me.y) ** 2);
    if (fd < r) {
      f.alive = false;
      me.mass += FOOD_MASS;
      eaten.push(f.id);
    }
  }
  if (eaten.length > 0) sendAteFood(eaten);

  // Respawn food (locally, deterministic by id)
  for (const f of foods) {
    if (!f.alive && Math.random() < 0.002) {
      f.x = Math.random() * WORLD_W;
      f.y = Math.random() * WORLD_H;
      f.hue = Math.floor(Math.random() * 360);
      f.alive = true;
    }
  }

  // Eat peers (I can eat if my mass > 1.3× theirs and overlap)
  for (const addr in peers) {
    const p = peers[addr];
    if (!p.alive) continue;
    const pr = massToRadius(p.mass);
    const d = Math.sqrt((p.x - me.x) ** 2 + (p.y - me.y) ** 2);
    if (me.mass > p.mass * 1.3 && d < r * EAT_OVERLAP) {
      me.mass += Math.round(p.mass * 0.8);
      p.alive = false;
      sendKill(addr);
      // Post to Delta Chat conversation
      window.webxdc.sendUpdate({
        payload: { type: "eaten", eater: me.name, victim: p.name },
        info: "🍽️ " + me.name + " ate " + p.name + "!",
      }, "");
    }
  }

  // Slow mass decay
  if (me.mass > 15) me.mass -= 0.005;

  // Lerp peers
  for (const addr in peers) {
    const p = peers[addr];
    p.x += (p.rx - p.x) * LERP_SPEED;
    p.y += (p.ry - p.y) * LERP_SPEED;
    p.mass += (p.rmass - p.mass) * LERP_SPEED;
  }

  $scoreVal.textContent = "Score: " + Math.round(me.mass);
}

// ─── Draw ───
function draw() {
  ctx.fillStyle = "#0b0b12";
  ctx.fillRect(0, 0, W, H);

  // Camera offset (centered on player)
  const camX = me.x - W / 2;
  const camY = me.y - H / 2;

  ctx.save();
  ctx.translate(-camX, -camY);

  drawGrid(camX, camY);
  drawBorder();
  drawFood(camX, camY);
  drawPeers();
  if (me.alive) drawCell(me.x, me.y, me.mass, me.color, me.name);

  ctx.restore();
}

function drawGrid(cx, cy) {
  ctx.strokeStyle = "rgba(255,255,255,0.04)";
  ctx.lineWidth = 1;
  const step = 50;
  const sx = Math.floor(cx / step) * step;
  const sy = Math.floor(cy / step) * step;
  ctx.beginPath();
  for (let x = sx; x < cx + W + step; x += step) {
    ctx.moveTo(x, cy); ctx.lineTo(x, cy + H);
  }
  for (let y = sy; y < cy + H + step; y += step) {
    ctx.moveTo(cx, y); ctx.lineTo(cx + W, y);
  }
  ctx.stroke();
}

function drawBorder() {
  ctx.strokeStyle = "rgba(255,255,255,0.15)";
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, WORLD_W, WORLD_H);
}

function drawFood(cx, cy) {
  for (const f of foods) {
    if (!f.alive) continue;
    // Cull off-screen
    if (f.x < cx - 10 || f.x > cx + W + 10 || f.y < cy - 10 || f.y > cy + H + 10) continue;
    ctx.fillStyle = "hsl(" + f.hue + ",80%,55%)";
    ctx.beginPath();
    ctx.arc(f.x, f.y, FOOD_RADIUS, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawPeers() {
  // Sort by mass so bigger are drawn on top
  const sortable = [];
  for (const addr in peers) {
    const p = peers[addr];
    if (!p.alive) continue;
    sortable.push(p);
  }
  sortable.sort((a, b) => a.mass - b.mass);
  for (const p of sortable) {
    drawCell(p.x, p.y, p.mass, p.color, p.name);
  }
}

function drawCell(x, y, mass, color, name) {
  const r = massToRadius(mass);

  // Glow
  const g = ctx.createRadialGradient(x, y, r * 0.8, x, y, r * 1.5);
  g.addColorStop(0, color + "33");
  g.addColorStop(1, color + "00");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.5, 0, Math.PI * 2);
  ctx.fill();

  // Body
  ctx.fillStyle = color;
  ctx.strokeStyle = darken(color);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Name
  const fontSize = Math.max(r / 3, 11);
  ctx.font = "bold " + fontSize + "px Inter,sans-serif";
  ctx.fillStyle = "#fff";
  ctx.strokeStyle = "#000";
  ctx.lineWidth = 2.5;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.miterLimit = 1;
  ctx.lineJoin = "round";
  ctx.strokeText(name, x, y - fontSize * 0.1);
  ctx.fillText(name, x, y - fontSize * 0.1);

  // Mass number
  const mFontSize = Math.max(fontSize * 0.6, 9);
  ctx.font = "600 " + mFontSize + "px Inter,sans-serif";
  ctx.strokeText(Math.round(mass), x, y + fontSize * 0.8);
  ctx.fillText(Math.round(mass), x, y + fontSize * 0.8);
}

function darken(hex) {
  let r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
  return "#" + ((r*0.8|0).toString(16).padStart(2,"0")) +
               ((g*0.8|0).toString(16).padStart(2,"0")) +
               ((b*0.8|0).toString(16).padStart(2,"0"));
}

// ─── Leaderboard ───
function updateLeaderboard() {
  const entries = [];
  if (me.alive) entries.push({ name: me.name, mass: me.mass, isMe: true });
  for (const addr in peers) {
    const p = peers[addr];
    if (p.alive) entries.push({ name: p.name, mass: p.mass, isMe: false });
  }
  entries.sort((a, b) => b.mass - a.mass);
  $lbList.innerHTML = entries.slice(0, 8).map(e =>
    `<li class="${e.isMe ? "me" : ""}">${esc(e.name)}</li>`
  ).join("");
}

function esc(s) { const d = document.createElement("span"); d.textContent = s; return d.innerHTML; }

// ─── Cleanup ───
function cleanPeers() {
  const now = Date.now();
  for (const addr in peers) {
    if (now - peers[addr].lastSeen > 10000) delete peers[addr];
  }
}

})();
