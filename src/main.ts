// ===== 星塵彈珠台：遊戲主程式 =====
// 物理運動交給 Matter.js 計算，畫面用 Canvas 自己畫。

import Matter from "matter-js";
import "./style.css";
import { isMuted, setMuted, sfx, unlockAudio } from "./audio";

const { Engine, Bodies, Body, Composite, Events, Vertices } = Matter;

// ---------- 基本常數 ----------
const W = 480; // 檯面邏輯寬度
const H = 800; // 檯面邏輯高度
const STEP = 1000 / 240; // 每一小步的物理時間（毫秒），切細一點球才不會穿牆
const BALL_R = 9;
const MAX_SPEED = 32; // 球速上限
const WALL_T = 14; // 牆壁厚度
const TOTAL_BALLS = 3;

const LANE_X = 440; // 發球道中心
const BALL_START = { x: LANE_X, y: 720 };

const COLOR = {
  wall: "#3d6b7a",
  wallGlow: "#6fd3e8",
  amber: "#ffb830",
  coral: "#ff5d73",
  mint: "#4be3c1",
  text: "#f1ead8",
};

// ---------- 取得畫面元素 ----------
function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到畫面元素：${id}`);
  return el as T;
}

const canvas = $<HTMLCanvasElement>("table");
const g = canvas.getContext("2d")!;
const scoreEl = $("score");
const ballsEl = $("balls");
const overlayEl = $("gameover");
const finalScoreEl = $("final-score");
const restartBtn = $<HTMLButtonElement>("restart");
const againBtn = $<HTMLButtonElement>("again");
const muteBtn = $<HTMLButtonElement>("mute");

// 依螢幕解析度設定畫布，畫面才不會模糊
const dpr = Math.min(window.devicePixelRatio || 1, 2);
canvas.width = W * dpr;
canvas.height = H * dpr;
g.scale(dpr, dpr);

// ---------- 物理世界 ----------
const engine = Engine.create();
engine.gravity.y = 1.1;
engine.positionIterations = 10;
engine.velocityIterations = 8;
const world = engine.world;

// ---------- 牆壁 ----------
interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const wallSegments: Segment[] = [];

/** 建立一段牆壁的物理實體（不加入畫面清單） */
function makeWallBody(s: Segment): Matter.Body {
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  return Bodies.rectangle((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, len + 4, WALL_T, {
    isStatic: true,
    angle: Math.atan2(s.y2 - s.y1, s.x2 - s.x1),
    friction: 0,
    label: "wall",
  });
}

function addWall(x1: number, y1: number, x2: number, y2: number): void {
  const s = { x1, y1, x2, y2 };
  wallSegments.push(s);
  Composite.add(world, makeWallBody(s));
}

// 左右外牆
addWall(10, 240, 10, 800);
addWall(470, 240, 470, 800);

// 上方圓弧頂（用很多小段直線拼成）
const DOME = { x: 240, y: 240, r: 230 };
const DOME_PARTS = 28;
for (let i = 0; i < DOME_PARTS; i++) {
  const a1 = Math.PI + (Math.PI * i) / DOME_PARTS;
  const a2 = Math.PI + (Math.PI * (i + 1)) / DOME_PARTS;
  addWall(
    DOME.x + Math.cos(a1) * DOME.r,
    DOME.y + Math.sin(a1) * DOME.r,
    DOME.x + Math.cos(a2) * DOME.r,
    DOME.y + Math.sin(a2) * DOME.r,
  );
}

// 發球道隔板與底座
addWall(412, 240, 412, 800);
addWall(418, 752, 463, 752);

// 通往擋板的左右斜坡
addWall(17, 620, 107, 688);
addWall(406, 620, 316, 688);

// 兩側的小斜板：把沿著牆壁滑下來的球導向檯面中央
addWall(17, 330, 52, 362);
addWall(406, 330, 371, 362);

// 發球道閘門：球進入檯面後才關上，避免球掉回發球道
const GATE: Segment = { x1: 412, y1: 240, x2: 424, y2: 114 };
const gateBody = makeWallBody(GATE);
let gateClosed = false;

function setGate(closed: boolean): void {
  if (closed === gateClosed) return;
  gateClosed = closed;
  if (closed) Composite.add(world, gateBody);
  else Composite.remove(world, gateBody);
}

// ---------- 圓形得分柱 ----------
interface Bumper {
  x: number;
  y: number;
  r: number;
  flash: number; // 被撞到後的發光剩餘時間（毫秒）
}

const bumpers: Bumper[] = [
  { x: 130, y: 255, r: 24, flash: 0 },
  { x: 292, y: 255, r: 24, flash: 0 },
  { x: 211, y: 345, r: 26, flash: 0 },
];
const bumperById = new Map<number, Bumper>();

for (const b of bumpers) {
  const body = Bodies.circle(b.x, b.y, b.r, { isStatic: true, label: "bumper" });
  bumperById.set(body.id, b);
  Composite.add(world, body);
}

// ---------- 三角彈射板 ----------
interface Sling {
  verts: Matter.Vector[];
  a: Matter.Vector; // 彈射面的起點
  n: Matter.Vector; // 彈射方向
  flash: number;
}

function makeSling(mirror: boolean): Sling {
  const mx = (x: number) => (mirror ? 423 - x : x);
  const verts = [
    { x: mx(62), y: 520 },
    { x: mx(62), y: 600 },
    { x: mx(108), y: 628 },
  ];
  const nx = 108 / Math.hypot(108, 46);
  const ny = -46 / Math.hypot(108, 46);
  return { verts, a: verts[0], n: { x: mirror ? -nx : nx, y: ny }, flash: 0 };
}

const slings: Sling[] = [makeSling(false), makeSling(true)];
const slingById = new Map<number, Sling>();

for (const s of slings) {
  const c = Vertices.centre(s.verts.map((v) => ({ ...v })) as Matter.Vector[]);
  const body = Bodies.fromVertices(c.x, c.y, [s.verts.map((v) => ({ ...v }))], {
    isStatic: true,
    label: "sling",
  });
  slingById.set(body.id, s);
  Composite.add(world, body);
}

// ---------- 星燈（球滾過就點亮，不會擋球） ----------
interface Target {
  x: number;
  y: number;
  r: number;
  lit: boolean;
}

const targets: Target[] = [
  { x: 130, y: 160, r: 13, lit: false },
  { x: 211, y: 125, r: 13, lit: false },
  { x: 292, y: 160, r: 13, lit: false },
];
const targetById = new Map<number, Target>();
let bonusFlash = 0;

for (const t of targets) {
  const body = Bodies.circle(t.x, t.y, t.r, { isStatic: true, isSensor: true, label: "target" });
  targetById.set(body.id, t);
  Composite.add(world, body);
}

// ---------- 擋板 ----------
const FLIP_LEN = 80; // 擋板長度
const FLIP_T = 16; // 擋板厚度
const FLIP_OFFSET = FLIP_LEN / 2 - FLIP_T / 2; // 轉軸到擋板中心的距離
const FLIP_UP_SPEED = 22; // 往上揮的速度（每秒弧度）
const FLIP_DOWN_SPEED = 12; // 放開後回落的速度

interface Flipper {
  pivot: Matter.Vector;
  rest: number; // 放下時的角度
  active: number; // 抬起時的角度
  angle: number;
  pressed: boolean;
  body: Matter.Body;
}

// Matter.js 的型別定義沒有列出這兩個內部欄位，這裡補上
type MovableBody = Matter.Body & { positionPrev: Matter.Vector; anglePrev: number };

function makeFlipper(px: number, py: number, rest: number, active: number): Flipper {
  const body = Bodies.rectangle(
    px + Math.cos(rest) * FLIP_OFFSET,
    py + Math.sin(rest) * FLIP_OFFSET,
    FLIP_LEN,
    FLIP_T,
    { isStatic: true, angle: rest, chamfer: { radius: FLIP_T / 2 - 0.5 }, friction: 0, label: "flipper" },
  );
  Composite.add(world, body);
  return { pivot: { x: px, y: py }, rest, active, angle: rest, pressed: false, body };
}

const leftFlipper = makeFlipper(120, 700, 0.5, -0.5);
const rightFlipper = makeFlipper(303, 700, Math.PI - 0.5, Math.PI + 0.5);
const flippers = [leftFlipper, rightFlipper];

/** 每一小步把擋板轉向目標角度，並告訴物理引擎它「正在移動」，球才會被打出去 */
function updateFlipper(f: Flipper): void {
  const target = f.pressed ? f.active : f.rest;
  const prevAngle = f.angle;
  const diff = target - f.angle;
  // 往「抬起」方向移動時用較快的速度
  const goingUp = Math.sign(diff) === Math.sign(f.active - f.rest);
  const maxStep = ((goingUp ? FLIP_UP_SPEED : FLIP_DOWN_SPEED) * STEP) / 1000;
  f.angle += Math.max(-maxStep, Math.min(maxStep, diff));

  const body = f.body as MovableBody;
  const prevX = body.position.x;
  const prevY = body.position.y;
  Body.setPosition(body, {
    x: f.pivot.x + Math.cos(f.angle) * FLIP_OFFSET,
    y: f.pivot.y + Math.sin(f.angle) * FLIP_OFFSET,
  });
  Body.setAngle(body, f.angle);
  body.positionPrev.x = prevX;
  body.positionPrev.y = prevY;
  body.anglePrev = prevAngle;
}

// ---------- 球 ----------
const ball = Bodies.circle(BALL_START.x, BALL_START.y, BALL_R, {
  restitution: 0.35,
  friction: 0,
  frictionStatic: 0,
  frictionAir: 0.002,
  density: 0.004,
  label: "ball",
});
Composite.add(world, ball);

// ---------- 遊戲狀態 ----------
type GameState = "ready" | "playing" | "gameover";

let state: GameState = "ready";
let score = 0;
let ballsLeft = TOTAL_BALLS;
let charging = false;
let charge = 0; // 蓄力程度 0～1

function addScore(points: number): void {
  score += points;
  scoreEl.textContent = score.toLocaleString("zh-TW");
}

function updateBallsText(): void {
  ballsEl.textContent = String(ballsLeft);
}

/** 把球放回發球道，準備發球 */
function serveBall(): void {
  setGate(false);
  Body.setPosition(ball, BALL_START);
  Body.setVelocity(ball, { x: 0, y: 0 });
  Body.setAngularVelocity(ball, 0);
  charging = false;
  charge = 0;
  state = "ready";
}

function newGame(): void {
  score = 0;
  ballsLeft = TOTAL_BALLS;
  addScore(0);
  updateBallsText();
  for (const t of targets) t.lit = false;
  overlayEl.hidden = true;
  serveBall();
}

function ballInLane(): boolean {
  return ball.position.x > 418 && ball.position.y > 690;
}

function startCharge(): void {
  if (state !== "ready" || charging || !ballInLane()) return;
  charging = true;
  charge = 0;
}

function releaseCharge(): void {
  if (!charging) return;
  charging = false;
  if (state === "ready" && ballInLane()) {
    Body.setVelocity(ball, { x: 0, y: -(15 + 15 * charge) });
    sfx.launch();
  }
  charge = 0;
}

function loseBall(): void {
  sfx.drain();
  ballsLeft -= 1;
  updateBallsText();
  if (ballsLeft > 0) {
    serveBall();
  } else {
    state = "gameover";
    setGate(false);
    // 把球停在畫面外，等待重新開始
    Body.setPosition(ball, { x: BALL_START.x, y: BALL_START.y });
    Body.setVelocity(ball, { x: 0, y: 0 });
    finalScoreEl.textContent = score.toLocaleString("zh-TW");
    overlayEl.hidden = false;
  }
}

// ---------- 碰撞處理：得分與彈射 ----------
Events.on(engine, "collisionStart", (event) => {
  for (const pair of event.pairs) {
    const other = pair.bodyA === ball ? pair.bodyB : pair.bodyB === ball ? pair.bodyA : null;
    if (!other || state === "gameover") continue;

    const bumper = bumperById.get(other.id);
    if (bumper) {
      // 得分柱：把球從柱子中心往外彈
      const dx = ball.position.x - bumper.x;
      const dy = ball.position.y - bumper.y;
      const d = Math.hypot(dx, dy) || 1;
      Body.setVelocity(ball, { x: (dx / d) * 13, y: (dy / d) * 13 });
      bumper.flash = 160;
      addScore(100);
      sfx.bumper();
      continue;
    }

    const sling = slingById.get(other.id);
    if (sling) {
      // 彈射板：只有撞到斜面那一側才會彈
      const side = (ball.position.x - sling.a.x) * sling.n.x + (ball.position.y - sling.a.y) * sling.n.y;
      if (side > 0) {
        // 彈射方向偏向上方並帶一點隨機，避免球在左右兩片彈射板之間無限來回
        const kx = sling.n.x + (Math.random() - 0.5) * 0.3;
        const ky = sling.n.y - 0.6;
        const kLen = Math.hypot(kx, ky);
        const power = 11 + Math.random() * 3;
        Body.setVelocity(ball, { x: (kx / kLen) * power, y: (ky / kLen) * power });
        sling.flash = 160;
        addScore(50);
        sfx.sling();
      }
      continue;
    }

    const target = targetById.get(other.id);
    if (target && !target.lit) {
      target.lit = true;
      addScore(200);
      if (targets.every((t) => t.lit)) {
        // 三盞全亮：加碼獎勵後重置
        addScore(2000);
        bonusFlash = 900;
        sfx.bonus();
        setTimeout(() => {
          for (const t of targets) t.lit = false;
        }, 900);
      } else {
        sfx.target();
      }
    }
  }
});

// ---------- 每一小步的遊戲邏輯 ----------
function stepGame(): void {
  for (const f of flippers) updateFlipper(f);

  if (charging) charge = Math.min(1, charge + STEP / 900);

  Engine.update(engine, STEP);

  if (state === "gameover") {
    // 結算時讓球停在發球道，不再亂跑
    Body.setPosition(ball, BALL_START);
    Body.setVelocity(ball, { x: 0, y: 0 });
    return;
  }

  // 限制球速，避免太快穿牆
  const v = Body.getVelocity(ball);
  const speed = Math.hypot(v.x, v.y);
  if (speed > MAX_SPEED) {
    Body.setVelocity(ball, { x: (v.x / speed) * MAX_SPEED, y: (v.y / speed) * MAX_SPEED });
  }

  // 球離開發球道進入檯面：關上閘門
  if (state === "ready" && ball.position.x < 395) {
    state = "playing";
    setGate(true);
  }

  // 球掉出檯面底部，或意外飛出畫面
  const p = ball.position;
  if (p.y > H + 30 || p.y < -60 || p.x < -60 || p.x > W + 60) {
    loseBall();
  }
}

// ---------- 畫面繪製 ----------
// 背景的小星點（固定位置，只算一次）
const stars = Array.from({ length: 70 }, (_, i) => ({
  x: 20 + ((i * 97) % 380),
  y: 30 + ((i * 173) % 740),
  r: 0.6 + ((i * 7) % 10) / 10,
  a: 0.15 + ((i * 13) % 10) / 25,
}));

function drawBackground(): void {
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#12222b");
  bg.addColorStop(1, "#0a1013");
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  for (const s of stars) {
    g.globalAlpha = s.a;
    g.fillStyle = COLOR.text;
    g.beginPath();
    g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;

  // 檯面中央的裝飾圓環
  g.strokeStyle = "rgba(75, 227, 193, 0.12)";
  g.lineWidth = 2;
  for (const r of [60, 95, 130]) {
    g.beginPath();
    g.arc(211, 470, r, 0, Math.PI * 2);
    g.stroke();
  }
}

function drawSegment(s: Segment, color: string, width: number): void {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(s.x1, s.y1);
  g.lineTo(s.x2, s.y2);
  g.stroke();
}

function drawWalls(): void {
  for (const s of wallSegments) drawSegment(s, COLOR.wall, WALL_T);
  for (const s of wallSegments) drawSegment(s, COLOR.wallGlow, 2);
  if (gateClosed) {
    drawSegment(GATE, COLOR.wall, WALL_T);
    drawSegment(GATE, COLOR.amber, 2);
  }
}

function drawTargets(): void {
  for (const t of targets) {
    const on = t.lit || bonusFlash > 0;
    g.shadowColor = COLOR.amber;
    g.shadowBlur = on ? 18 : 0;
    g.fillStyle = on ? COLOR.amber : "rgba(255, 184, 48, 0.12)";
    g.strokeStyle = COLOR.amber;
    g.lineWidth = 2;
    g.beginPath();
    // 畫一顆五角星
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 === 0 ? t.r : t.r * 0.45;
      const ang = -Math.PI / 2 + (Math.PI * i) / 5;
      const x = t.x + Math.cos(ang) * rad;
      const y = t.y + Math.sin(ang) * rad;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.shadowBlur = 0;
}

function drawBumpers(): void {
  for (const b of bumpers) {
    const hit = b.flash > 0;
    g.shadowColor = COLOR.coral;
    g.shadowBlur = hit ? 28 : 8;
    g.fillStyle = hit ? "#ffd0d6" : COLOR.coral;
    g.beginPath();
    g.arc(b.x, b.y, b.r + (hit ? 3 : 0), 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = "#16242b";
    g.beginPath();
    g.arc(b.x, b.y, b.r * 0.62, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = hit ? COLOR.text : COLOR.amber;
    g.beginPath();
    g.arc(b.x, b.y, b.r * 0.3, 0, Math.PI * 2);
    g.fill();
  }
}

function drawSlings(): void {
  for (const s of slings) {
    const hit = s.flash > 0;
    g.shadowColor = COLOR.mint;
    g.shadowBlur = hit ? 24 : 6;
    g.fillStyle = hit ? "#c9fff2" : "#1d6b5d";
    g.strokeStyle = COLOR.mint;
    g.lineWidth = 3;
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(s.verts[0].x, s.verts[0].y);
    g.lineTo(s.verts[1].x, s.verts[1].y);
    g.lineTo(s.verts[2].x, s.verts[2].y);
    g.closePath();
    g.fill();
    g.stroke();
  }
  g.shadowBlur = 0;
}

function drawFlippers(): void {
  for (const f of flippers) {
    const len = FLIP_LEN - FLIP_T;
    g.shadowColor = COLOR.amber;
    g.shadowBlur = f.pressed ? 16 : 4;
    g.strokeStyle = COLOR.amber;
    g.lineWidth = FLIP_T;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(f.pivot.x, f.pivot.y);
    g.lineTo(f.pivot.x + Math.cos(f.angle) * len, f.pivot.y + Math.sin(f.angle) * len);
    g.stroke();
    g.shadowBlur = 0;
    g.fillStyle = "#7a4d00";
    g.beginPath();
    g.arc(f.pivot.x, f.pivot.y, 4, 0, Math.PI * 2);
    g.fill();
  }
}

function drawPlunger(): void {
  // 發球彈簧：蓄力時往下縮
  const top = 746 + charge * 28;
  g.fillStyle = COLOR.coral;
  g.fillRect(LANE_X - 12, top, 24, 8);
  g.fillStyle = "#8b98a0";
  g.fillRect(LANE_X - 4, top + 8, 8, H - top);

  // 蓄力條
  if (charging) {
    g.fillStyle = "rgba(255, 255, 255, 0.15)";
    g.fillRect(LANE_X - 14, 560, 28, 110);
    g.fillStyle = charge > 0.8 ? COLOR.coral : COLOR.amber;
    g.fillRect(LANE_X - 14, 670 - 110 * charge, 28, 110 * charge);
  }
}

function drawBall(): void {
  if (state === "gameover") return;
  const { x, y } = ball.position;
  const grad = g.createRadialGradient(x - 3, y - 3, 1, x, y, BALL_R);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(1, "#8fa3ad");
  g.shadowColor = "#ffffff";
  g.shadowBlur = 8;
  g.fillStyle = grad;
  g.beginPath();
  g.arc(x, y, BALL_R, 0, Math.PI * 2);
  g.fill();
  g.shadowBlur = 0;
}

function drawHint(): void {
  if (state !== "ready" || !ballInLane() || charging) return;
  g.fillStyle = COLOR.text;
  g.font = '700 18px "Microsoft JhengHei", "PingFang TC", sans-serif';
  g.textAlign = "center";
  g.fillText("按住空白鍵蓄力，放開發球", 211, 470);
  g.font = '14px "Microsoft JhengHei", "PingFang TC", sans-serif';
  g.fillStyle = "#9bb0b5";
  g.fillText("手機：按住檯面再放開", 211, 496);
}

function draw(dt: number): void {
  // 發光效果倒數
  for (const b of bumpers) b.flash = Math.max(0, b.flash - dt);
  for (const s of slings) s.flash = Math.max(0, s.flash - dt);
  bonusFlash = Math.max(0, bonusFlash - dt);

  drawBackground();
  drawTargets();
  drawWalls();
  drawSlings();
  drawBumpers();
  drawPlunger();
  drawFlippers();
  drawBall();
  drawHint();
}

// ---------- 主迴圈：固定小步計算物理，再畫一次畫面 ----------
let lastTime = performance.now();
let accumulator = 0;

function frame(now: number): void {
  const dt = Math.min(now - lastTime, 50); // 分頁切走再回來時，不要一次補算太多
  lastTime = now;
  accumulator += dt;
  while (accumulator >= STEP) {
    stepGame();
    accumulator -= STEP;
  }
  draw(dt);
  requestAnimationFrame(frame);
}

// ---------- 鍵盤操作 ----------
function pressFlipper(f: Flipper, down: boolean): void {
  if (f.pressed === down) return;
  f.pressed = down;
  if (down && state !== "gameover") sfx.flipper();
}

function isLeftKey(e: KeyboardEvent): boolean {
  return e.code === "KeyZ" || e.code === "ArrowLeft";
}

function isRightKey(e: KeyboardEvent): boolean {
  return e.code === "Slash" || e.code === "ArrowRight";
}

window.addEventListener("keydown", (e) => {
  const isGameKey = isLeftKey(e) || isRightKey(e) || e.code === "Space";
  if (!isGameKey) return;
  // 焦點在按鈕上時，空白鍵保留給按鈕使用
  if (e.code === "Space" && e.target instanceof HTMLButtonElement) return;
  e.preventDefault();
  if (e.repeat) return;
  unlockAudio();
  if (isLeftKey(e)) pressFlipper(leftFlipper, true);
  else if (isRightKey(e)) pressFlipper(rightFlipper, true);
  else startCharge();
});

window.addEventListener("keyup", (e) => {
  if (isLeftKey(e)) pressFlipper(leftFlipper, false);
  else if (isRightKey(e)) pressFlipper(rightFlipper, false);
  else if (e.code === "Space") releaseCharge();
});

// 視窗失去焦點時放開所有按鍵，避免擋板卡在抬起狀態
window.addEventListener("blur", () => {
  pressFlipper(leftFlipper, false);
  pressFlipper(rightFlipper, false);
  charging = false;
  charge = 0;
});

// ---------- 觸控／滑鼠操作 ----------
const pointerSide = new Map<number, Flipper>();

canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  unlockAudio();
  const rect = canvas.getBoundingClientRect();
  const f = e.clientX - rect.left < rect.width / 2 ? leftFlipper : rightFlipper;
  pointerSide.set(e.pointerId, f);
  pressFlipper(f, true);
  startCharge();
});

function pointerEnd(e: PointerEvent): void {
  const f = pointerSide.get(e.pointerId);
  if (!f) return;
  pointerSide.delete(e.pointerId);
  // 同一側還有其他手指按著時，擋板維持抬起
  if (![...pointerSide.values()].includes(f)) pressFlipper(f, false);
  if (pointerSide.size === 0) releaseCharge();
}

window.addEventListener("pointerup", pointerEnd);
window.addEventListener("pointercancel", pointerEnd);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------- 按鈕 ----------
restartBtn.addEventListener("click", () => {
  unlockAudio();
  newGame();
  restartBtn.blur();
});

againBtn.addEventListener("click", () => {
  unlockAudio();
  newGame();
  againBtn.blur();
});

muteBtn.addEventListener("click", () => {
  unlockAudio();
  setMuted(!isMuted());
  muteBtn.textContent = isMuted() ? "音效：關" : "音效：開";
  muteBtn.setAttribute("aria-pressed", String(isMuted()));
  muteBtn.blur();
});

// 開發時的除錯用資訊（打包後不會包含）
if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__pinball = {
    info: () => ({ x: Math.round(ball.position.x), y: Math.round(ball.position.y), state, score, ballsLeft }),
  };
}

// ---------- 開始 ----------
newGame();
requestAnimationFrame(frame);
