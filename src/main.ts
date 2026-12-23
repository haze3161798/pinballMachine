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
const CENTER_X = 211; // 檯面（不含發球道）的中心線

const COLOR = {
  wall: "#3d6b7a",
  wallDark: "#0a181d",
  wallGlow: "#9fe6f5",
  amber: "#ffb830",
  coral: "#ff5d73",
  mint: "#4be3c1",
  violet: "#8f7bff",
  text: "#f1ead8",
  muted: "#9bb0b5",
};

const FONT = '"Microsoft JhengHei", "PingFang TC", "Noto Sans TC", sans-serif';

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
const finalRankEl = $("final-rank");
const rankEl = $("rank");
const messageEl = $("message");
const missionNameEl = $("mission-name");
const missionDescEl = $("mission-desc");
const missionBarEl = $("mission-bar");
const missionTimeEl = $("mission-time");
const restartBtn = $<HTMLButtonElement>("restart");
const nudgeBtn = $<HTMLButtonElement>("nudge");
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
  t?: number; // 厚度，沒寫就用預設值
}

const wallSegments: Segment[] = [];

/** 建立一段牆壁的物理實體（不加入畫面清單） */
function makeWallBody(s: Segment): Matter.Body {
  const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1);
  return Bodies.rectangle((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, len + 4, s.t ?? WALL_T, {
    isStatic: true,
    angle: Math.atan2(s.y2 - s.y1, s.x2 - s.x1),
    friction: 0,
    label: "wall",
  });
}

function addWall(x1: number, y1: number, x2: number, y2: number, t = WALL_T): void {
  const s = { x1, y1, x2, y2, t };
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

const THIN = 8; // 細牆的厚度

// 外側通道的隔板：隔出通往擋板的「內側通道」和會漏球的「外側通道」
addWall(47, 540, 47, 800, THIN);
addWall(376, 540, 376, 800, THIN);

// 通往擋板的左右斜坡
addWall(47, 640, 107, 688, THIN);
addWall(376, 640, 316, 688, THIN);

// 左側小斜板：把沿著牆壁滑下來的球導向檯面中央
addWall(17, 330, 52, 362);

// 右側環形軌道：內牆與隔板之間形成一條通道，球可以從下方衝上去繞過圓弧頂
addWall(374, 262, 374, 392, THIN);
// 環形軌道出口下方的小斜板，避免球直接掉進外側通道
addWall(406, 435, 380, 458, THIN);

// 細牆的頂端補上圓頭：原本頂端是平的，球垂直落下時會剛好停在上面卡住
for (const [x, y] of [
  [47, 540],
  [376, 540],
  [374, 262],
]) {
  Composite.add(world, Bodies.circle(x, y, THIN / 2 + 1, { isStatic: true, friction: 0, label: "wall" }));
}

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

// ---------- 小圓柱（單純擋球、增加變化） ----------
const posts = [
  { x: 170, y: 148, r: 5 },
  { x: 252, y: 148, r: 5 },
];
for (const p of posts) {
  Composite.add(world, Bodies.circle(p.x, p.y, p.r, { isStatic: true, restitution: 0.6, label: "post" }));
}

// ---------- 圓形得分柱 ----------
interface Bumper {
  x: number;
  y: number;
  r: number;
  flash: number; // 被撞到後的發光剩餘時間（毫秒）
  points: number;
  kick: number; // 把球彈開的力道
}

const bumpers: Bumper[] = [
  // 第一組：中央的三根大得分柱
  { x: 130, y: 255, r: 24, flash: 0, points: 100, kick: 13 },
  { x: 292, y: 255, r: 24, flash: 0, points: 100, kick: 13 },
  { x: CENTER_X, y: 345, r: 26, flash: 0, points: 100, kick: 13 },
  // 第二組：右上角的兩根小得分柱
  { x: 345, y: 212, r: 13, flash: 0, points: 50, kick: 11 },
  { x: 362, y: 166, r: 13, flash: 0, points: 50, kick: 11 },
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
    { x: mx(76), y: 520 },
    { x: mx(76), y: 600 },
    { x: mx(122), y: 628 },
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
  { x: CENTER_X, y: 118, r: 13, lit: false },
  { x: 292, y: 160, r: 13, lit: false },
];
const targetById = new Map<number, Target>();
let bonusFlash = 0;

for (const t of targets) {
  const body = Bodies.circle(t.x, t.y, t.r, { isStatic: true, isSensor: true, label: "target" });
  targetById.set(body.id, t);
  Composite.add(world, body);
}

// ---------- 立牌標靶（撞到會倒下，整排倒完有獎勵） ----------
interface DropTarget {
  x: number;
  y: number;
  w: number;
  h: number;
  down: boolean;
  bank: number; // 0＝左排、1＝右排
  body: Matter.Body;
}

const dropTargets: DropTarget[] = [];
const dropById = new Map<number, DropTarget>();

for (const bank of [0, 1]) {
  // 左排貼著左牆，右排貼在環形軌道的內牆上
  for (const y of bank === 0 ? [400, 432, 464] : [290, 322, 354]) {
    const x = bank === 0 ? 31 : 366;
    const body = Bodies.rectangle(x, y, 9, 26, { isStatic: true, label: "drop" });
    const d: DropTarget = { x, y, w: 9, h: 26, down: false, bank, body };
    dropTargets.push(d);
    dropById.set(body.id, d);
    Composite.add(world, body);
  }
}

function resetDropBank(bank: number): void {
  for (const d of dropTargets) {
    if (d.bank === bank && d.down) {
      d.down = false;
      Composite.add(world, d.body);
    }
  }
}

// ---------- 星門（球掉進去會被吸住，再彈出來） ----------
const saucer = { x: CENTER_X, y: 208, r: 14, hold: 0, cooldown: 0, flash: 0 };
const saucerBody = Bodies.circle(saucer.x, saucer.y, 4, { isStatic: true, isSensor: true, label: "saucer" });
Composite.add(world, saucerBody);

// ---------- 旋轉門（球穿過時會轉動並連續加分，不會擋球） ----------
const spinner = { x: 38, y: 222, w: 38, angle: 0, vel: 0, turned: 0 };
const spinnerBody = Bodies.rectangle(spinner.x, spinner.y, spinner.w, 6, {
  isStatic: true,
  isSensor: true,
  label: "spinner",
});
Composite.add(world, spinnerBody);

// ---------- 坡道（球衝上去後沿著高架軌道滑到左側通道，途中不會撞到檯面上的東西） ----------
const RAMP_PTS: Matter.Vector[] = [
  { x: 150, y: 405 },
  { x: 149, y: 360 },
  { x: 135, y: 318 },
  { x: 105, y: 302 },
  { x: 77, y: 318 },
  { x: 63, y: 360 },
  { x: 63, y: 430 },
  { x: 63, y: 505 },
];
const RAMP_MS = 1100; // 滑完整條坡道的時間
const ramp = { active: false, t: 0 };

/** 取得坡道上某個進度（0～1）的位置，用平滑曲線把各個點連起來 */
function rampPoint(t: number): Matter.Vector {
  const n = RAMP_PTS.length - 1;
  const f = Math.min(Math.max(t, 0), 1) * n;
  const i = Math.min(Math.floor(f), n - 1);
  const u = f - i;
  const p0 = RAMP_PTS[Math.max(i - 1, 0)];
  const p1 = RAMP_PTS[i];
  const p2 = RAMP_PTS[i + 1];
  const p3 = RAMP_PTS[Math.min(i + 2, n)];
  const curve = (a: number, b: number, c: number, d: number) =>
    0.5 * (2 * b + (-a + c) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u);
  return { x: curve(p0.x, p1.x, p2.x, p3.x), y: curve(p0.y, p1.y, p2.y, p3.y) };
}

// 畫坡道用的左右兩條軌道線（只算一次）
const rampPath = Array.from({ length: 49 }, (_, i) => rampPoint(i / 48));
const rampRails = rampPath.map((p, i) => {
  const a = rampPath[Math.max(i - 1, 0)];
  const b = rampPath[Math.min(i + 1, rampPath.length - 1)];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const nx = -(b.y - a.y) / len;
  const ny = (b.x - a.x) / len;
  return { lx: p.x + nx * 13, ly: p.y + ny * 13, rx: p.x - nx * 13, ry: p.y - ny * 13 };
});

// ---------- 環形軌道、外側通道與護盾 ----------
let orbitCooldown = 0; // 避免同一趟重複計分
let orbitFlash = 0;
let shield = true; // 護盾亮著時，球掉進外側通道可以救回一次
let stillTime = 0; // 球靜止不動的累計時間，太久就輕推一下

// ---------- STARDUST 字母燈（撞得分柱會依序點亮） ----------
const LETTERS = "STARDUST".split("");
const PLANET = { x: CENTER_X, y: 478, r: 32 };
const letterPos = LETTERS.map((_, i) => {
  const ang = ((155 - (i * 130) / (LETTERS.length - 1)) * Math.PI) / 180;
  return { x: PLANET.x + Math.cos(ang) * 104, y: PLANET.y + Math.sin(ang) * 104 };
});
let lettersLit = 0;
let lettersFlash = 0;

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
  const target = f.pressed && !tilted ? f.active : f.rest; // 機台傾斜時擋板失效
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

// ---------- 畫面特效用的資料 ----------
interface Popup {
  x: number;
  y: number;
  text: string;
  life: number;
  color: string;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

const popups: Popup[] = [];
const sparks: Spark[] = [];
const trail: Matter.Vector[] = [];
let banner = { text: "", life: 0 };

function addPopup(x: number, y: number, points: number, color: string): void {
  popups.push({ x, y, text: `+${points.toLocaleString("zh-TW")}`, life: 800, color });
}

function addSparks(x: number, y: number, color: string, count: number): void {
  for (let i = 0; i < count; i++) {
    const ang = Math.random() * Math.PI * 2;
    const speed = 0.05 + Math.random() * 0.2;
    sparks.push({ x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, life: 350 + Math.random() * 250, color });
  }
}

function showBanner(text: string): void {
  banner = { text, life: 1600 };
}

// ---------- 遊戲狀態 ----------
type GameState = "ready" | "playing" | "gameover";

let state: GameState = "ready";
let score = 0;
let ballsLeft = TOTAL_BALLS;
let charging = false;
let charge = 0; // 蓄力程度 0～1

// ---------- 搖晃機台：推球一把，但短時間內搖太多次機台會「傾斜」 ----------
const TILT_LIMIT = 3; // 短時間內搖到第幾次會傾斜
const TILT_COOL_MS = 5000; // 每隔這麼久，累積的搖晃次數減一
let tiltMeter = 0;
let tilted = false; // 傾斜後這顆球的擋板失效
let nudgeCooldown = 0;
let shake = 0; // 畫面晃動的剩餘時間（毫秒）

function nudge(): void {
  if (state !== "playing" || tilted || nudgeCooldown > 0 || ramp.active || saucer.hold > 0) return;
  nudgeCooldown = 350;
  shake = 220;
  stillTime = 0;

  // 把球往上、往檯面中央推一把
  const v = Body.getVelocity(ball);
  const dir = ball.position.x < CENTER_X ? 1 : -1;
  Body.setVelocity(ball, { x: v.x + dir * (2.5 + Math.random() * 1.5), y: v.y - 3.5 });

  tiltMeter += 1;
  if (tiltMeter >= TILT_LIMIT) {
    tilted = true;
    showBanner("機台傾斜！擋板失效");
    setMessage("搖得太用力，機台傾斜了！這顆球的擋板失效");
    sfx.drain();
  } else if (tiltMeter >= TILT_LIMIT - 1) {
    showBanner("警告！再搖就要傾斜了");
    setMessage("警告！短時間內再搖一次，機台就會傾斜");
    sfx.drop();
  } else {
    sfx.drop();
  }
}

function fmt(n: number): string {
  return n.toLocaleString("zh-TW");
}

/** 加分（雙倍期間自動乘以 2），回傳實際加了幾分 */
function addScore(points: number): number {
  const gained = points * (doubleTime > 0 ? 2 : 1);
  score += gained;
  scoreEl.textContent = fmt(score);
  return gained;
}

function setMessage(text: string): void {
  messageEl.textContent = text;
}

// ---------- 能量燈盤：撞機關累積能量，集滿後一段時間內得分加倍 ----------
const ENERGY_MAX = 16;
const DOUBLE_MS = 20000;
let energy = 0;
let doubleTime = 0; // 雙倍得分的剩餘時間（毫秒）

function addEnergy(amount: number): void {
  if (doubleTime > 0) return;
  energy = Math.min(ENERGY_MAX, energy + amount);
  if (energy >= ENERGY_MAX) {
    doubleTime = DOUBLE_MS;
    showBanner("能量全滿！雙倍得分");
    setMessage("能量全滿！20 秒內所有得分加倍");
    sfx.bonus();
  }
}

// ---------- 任務與階級 ----------
type MissionEvent = "bumper" | "sling" | "star" | "saucer" | "spin" | "ramp" | "orbit";

interface MissionDef {
  name: string;
  desc: string;
  event: MissionEvent;
  goal: number;
  seconds: number;
  reward: number;
}

const MISSIONS: MissionDef[] = [
  { name: "隕石清除", desc: "撞擊圓形得分柱 8 次", event: "bumper", goal: 8, seconds: 45, reward: 5000 },
  { name: "星圖繪製", desc: "點亮星燈 3 盞", event: "star", goal: 3, seconds: 60, reward: 7000 },
  { name: "彈射訓練", desc: "觸發三角彈射板 6 次", event: "sling", goal: 6, seconds: 45, reward: 6000 },
  { name: "引擎測試", desc: "讓旋轉門轉 16 個半圈", event: "spin", goal: 16, seconds: 60, reward: 7000 },
  { name: "星門校準", desc: "把球送進星門 2 次", event: "saucer", goal: 2, seconds: 75, reward: 9000 },
  { name: "環軌飛行", desc: "讓球通過右側環形軌道 2 次", event: "orbit", goal: 2, seconds: 75, reward: 8000 },
  { name: "坡道衝刺", desc: "把球打上坡道 2 次", event: "ramp", goal: 2, seconds: 90, reward: 10000 },
];

const RANKS = ["見習生", "領航員", "副艦長", "艦長", "星際指揮官", "星塵傳奇"];

let mission: { def: MissionDef; progress: number; timeLeft: number } | null = null;
let nextMission = 0;
let rank = 0;

function startMission(): void {
  const def = MISSIONS[nextMission % MISSIONS.length];
  nextMission += 1;
  mission = { def, progress: 0, timeLeft: def.seconds * 1000 };
  showBanner(`任務開始：${def.name}`);
  setMessage(`新任務「${def.name}」：${def.seconds} 秒內${def.desc}`);
  sfx.bonus();
}

function missionEvent(type: MissionEvent): void {
  if (!mission || mission.def.event !== type) return;
  mission.progress += 1;
  if (mission.progress < mission.def.goal) return;

  const gained = addScore(mission.def.reward);
  const name = mission.def.name;
  mission = null;
  if (rank < RANKS.length - 1) {
    rank += 1;
    setMessage(`「${name}」完成！晉升為${RANKS[rank]}`);
  } else {
    setMessage(`「${name}」完成！你已經是最高階級`);
  }
  showBanner(`任務完成！+${fmt(gained)}`);
  sfx.bonus();
}

/** 任務與雙倍得分的倒數（只有球在檯面上時才計時） */
function tickTimers(): void {
  if (state !== "playing") return;

  if (mission) {
    mission.timeLeft -= STEP;
    if (mission.timeLeft <= 0) {
      setMessage(`任務「${mission.def.name}」時間到，再擊倒一排立牌可以接新任務`);
      mission = null;
      sfx.drain();
    }
  }

  if (doubleTime > 0) {
    doubleTime -= STEP;
    if (doubleTime <= 0) {
      doubleTime = 0;
      energy = 0;
      setMessage("雙倍得分結束，重新累積能量吧");
    }
  }
}

/** 旋轉門慢慢停下來，每轉半圈加分 */
function tickSpinner(): void {
  if (spinner.vel <= 0) return;
  const delta = spinner.vel * STEP;
  spinner.angle += delta;
  spinner.turned += delta;
  spinner.vel *= 0.993;
  if (spinner.vel < 0.003) spinner.vel = 0;
  while (spinner.turned >= Math.PI) {
    spinner.turned -= Math.PI;
    addScore(20);
    missionEvent("spin");
    sfx.spin();
  }
}

// 把任務與階級顯示到面板上（內容有變才更新，避免每一格都重寫畫面）
let panelCache = "";

function renderPanel(): void {
  const name = mission ? mission.def.name : "尚未接下任務";
  const desc = mission
    ? `${mission.def.desc}（${mission.progress}／${mission.def.goal}）`
    : "擊倒一整排紫色立牌就能接下任務";
  const percent = mission ? Math.round((mission.progress / mission.def.goal) * 100) : 0;
  const notes: string[] = [];
  if (mission) notes.push(`任務剩餘 ${Math.ceil(mission.timeLeft / 1000)} 秒`);
  if (doubleTime > 0) notes.push(`雙倍得分 ${Math.ceil(doubleTime / 1000)} 秒`);
  const time = notes.join("・");

  const key = [name, desc, percent, time, rank].join("|");
  if (key === panelCache) return;
  panelCache = key;
  missionNameEl.textContent = name;
  missionDescEl.textContent = desc;
  missionBarEl.style.width = `${percent}%`;
  missionTimeEl.textContent = time;
  rankEl.textContent = RANKS[rank];
}

function updateBallsText(): void {
  ballsEl.textContent = String(ballsLeft);
}

/** 把球放回發球道，準備發球（relight＝是否重新點亮護盾） */
function serveBall(relight = true): void {
  setGate(false);
  ramp.active = false;
  ball.collisionFilter.mask = 0xffffffff;
  stillTime = 0;
  tiltMeter = 0;
  tilted = false;
  nudgeCooldown = 0;
  if (relight) shield = true;
  Body.setPosition(ball, BALL_START);
  Body.setVelocity(ball, { x: 0, y: 0 });
  Body.setAngularVelocity(ball, 0);
  charging = false;
  charge = 0;
  saucer.hold = 0;
  saucer.cooldown = 0;
  trail.length = 0;
  state = "ready";
  setMessage("按住空白鍵蓄力，放開發球");
}

function newGame(): void {
  score = 0;
  ballsLeft = TOTAL_BALLS;
  addScore(0);
  updateBallsText();
  for (const t of targets) t.lit = false;
  resetDropBank(0);
  resetDropBank(1);
  lettersLit = 0;
  lettersFlash = 0;
  energy = 0;
  doubleTime = 0;
  mission = null;
  nextMission = 0;
  rank = 0;
  spinner.vel = 0;
  popups.length = 0;
  sparks.length = 0;
  banner.life = 0;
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
    setMessage(`球掉了！還剩 ${ballsLeft} 顆，按住空白鍵發球`);
  } else {
    setMessage("遊戲結束，按「再玩一次」重新挑戰");
    finalRankEl.textContent = RANKS[rank];
    state = "gameover";
    setGate(false);
    saucer.hold = 0;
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
      Body.setVelocity(ball, { x: (dx / d) * bumper.kick, y: (dy / d) * bumper.kick });
      bumper.flash = 160;
      addPopup(bumper.x, bumper.y - bumper.r - 6, addScore(bumper.points), COLOR.coral);
      addEnergy(1);
      missionEvent("bumper");
      addSparks(bumper.x + (dx / d) * bumper.r, bumper.y + (dy / d) * bumper.r, COLOR.coral, 8);
      sfx.bumper();

      // 依序點亮 STARDUST 字母，全部點亮有大獎
      if (lettersFlash <= 0) {
        lettersLit += 1;
        if (lettersLit >= LETTERS.length) {
          showBanner(`星塵爆發！+${fmt(addScore(3000))}`);
          lettersFlash = 1400;
          lettersLit = 0;
          sfx.bonus();
        }
      }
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
        addPopup(ball.position.x, ball.position.y - 14, addScore(50), COLOR.mint);
        addEnergy(1);
        missionEvent("sling");
        addSparks(ball.position.x, ball.position.y, COLOR.mint, 6);
        sfx.sling();
      }
      continue;
    }

    const target = targetById.get(other.id);
    if (target) {
      if (target.lit) continue;
      target.lit = true;
      addPopup(target.x, target.y - 18, addScore(200), COLOR.amber);
      addEnergy(2);
      missionEvent("star");
      if (targets.every((t) => t.lit)) {
        // 三盞全亮：加碼獎勵後重置
        showBanner(`三星全亮！+${fmt(addScore(2000))}`);
        shield = true; // 順便重新點亮護盾
        bonusFlash = 900;
        sfx.bonus();
        setTimeout(() => {
          for (const t of targets) t.lit = false;
        }, 900);
      } else {
        sfx.target();
      }
      continue;
    }

    const drop = dropById.get(other.id);
    if (drop && !drop.down) {
      drop.down = true;
      const bank = drop.bank;
      // 不能在碰撞計算途中移除物體，所以排到這一步結束後再移除
      setTimeout(() => {
        if (drop.down) Composite.remove(world, drop.body);
      }, 0);
      addPopup(drop.x + (bank === 0 ? 24 : -24), drop.y, addScore(150), COLOR.violet);
      addEnergy(2);
      addSparks(drop.x, drop.y, COLOR.violet, 8);
      sfx.drop();
      if (dropTargets.filter((d) => d.bank === bank).every((d) => d.down)) {
        const bonus = addScore(1500);
        if (mission) {
          // 已經有任務在進行，只給整排獎勵
          showBanner(`整排擊倒！+${fmt(bonus)}`);
          sfx.bonus();
        } else {
          startMission();
        }
        setTimeout(() => resetDropBank(bank), 1200);
      }
      continue;
    }

    if (other === spinnerBody) {
      // 旋轉門：球越快，轉得越久
      const v = Body.getVelocity(ball);
      spinner.vel = Math.max(spinner.vel, Math.hypot(v.x, v.y) * 0.0022);
      continue;
    }

    if (other === saucerBody && saucer.cooldown <= 0 && saucer.hold <= 0 && state === "playing") {
      // 星門：吸住球一下子再彈出
      saucer.hold = 900;
      saucer.flash = 900;
      addPopup(saucer.x, saucer.y - 24, addScore(500), COLOR.mint);
      addEnergy(3);
      missionEvent("saucer");
      sfx.hole();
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

  tickTimers();
  tickSpinner();
  orbitCooldown = Math.max(0, orbitCooldown - STEP);
  nudgeCooldown = Math.max(0, nudgeCooldown - STEP);
  tiltMeter = Math.max(0, tiltMeter - STEP / TILT_COOL_MS);

  // 球在坡道上：沿著軌道前進，到終點後放回檯面
  if (ramp.active) {
    ramp.t += STEP / RAMP_MS;
    Body.setPosition(ball, rampPoint(ramp.t));
    if (ramp.t >= 1) {
      ramp.active = false;
      ball.collisionFilter.mask = 0xffffffff;
      Body.setVelocity(ball, { x: 0, y: 5 });
    } else {
      Body.setVelocity(ball, { x: 0, y: 0 });
    }
    return;
  }

  // 星門吸住球的期間，把球固定在洞口；時間到就往下彈出
  saucer.cooldown = Math.max(0, saucer.cooldown - STEP);
  if (saucer.hold > 0) {
    saucer.hold -= STEP;
    Body.setPosition(ball, { x: saucer.x, y: saucer.y });
    if (saucer.hold <= 0) {
      Body.setVelocity(ball, { x: (Math.random() - 0.5) * 12, y: 9 });
      saucer.cooldown = 1200;
      addSparks(saucer.x, saucer.y, COLOR.mint, 12);
      sfx.sling();
    } else {
      Body.setVelocity(ball, { x: 0, y: 0 });
    }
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
    setMessage(mission ? `任務進行中：${mission.def.desc}` : "擊倒一整排紫色立牌，接下任務！");
  }

  const p = ball.position;

  if (state === "playing") {
    // 坡道入口：球要夠快地往上衝才上得去
    if (Math.hypot(p.x - RAMP_PTS[0].x, p.y - RAMP_PTS[0].y) < 14 && v.y < -5) {
      ramp.active = true;
      ramp.t = 0;
      ball.collisionFilter.mask = 0; // 在坡道上不會撞到檯面上的東西
      addPopup(RAMP_PTS[0].x, RAMP_PTS[0].y - 24, addScore(1000), COLOR.amber);
      addEnergy(3);
      setMessage("衝上坡道！");
      sfx.hole();
      missionEvent("ramp");
      return;
    }

    // 環形軌道：球通過右側通道就得分
    if (orbitCooldown <= 0 && p.x > 378 && p.x < 405 && p.y > 300 && p.y < 340 && Math.abs(v.y) > 3) {
      orbitCooldown = 1500;
      orbitFlash = 500;
      addPopup(350, 320, addScore(300), COLOR.amber);
      addEnergy(2);
      sfx.target();
      missionEvent("orbit");
    }

    // 外側通道：護盾亮著就把球救回發球道，否則球會掉下去
    if (shield && p.y > 700 && (p.x < 44 || (p.x > 379 && p.x < 410))) {
      shield = false;
      showBanner("護盾啟動！球救回來了");
      sfx.bonus();
      serveBall(false);
      setMessage("護盾救了你一次！點亮三顆星可以重新開啟護盾");
      return;
    }

    // 球在檯面上完全靜止太久（卡住了）就輕輕推一下；停在擋板上不算
    if (speed < 0.25 && p.y < 640) {
      stillTime += STEP;
      if (stillTime > 1200) {
        stillTime = 0;
        // 橫向至少給一點力道，球才不會彈起來又落回原地
        const side = Math.random() < 0.5 ? -1 : 1;
        Body.setVelocity(ball, { x: side * (1.5 + Math.random() * 2), y: -4 });
      }
    } else {
      stillTime = 0;
    }
  }

  // 球掉出檯面底部，或意外飛出畫面
  if (p.y > H + 30 || p.y < -60 || p.x < -60 || p.x > W + 60) {
    loseBall();
  }
}

// ---------- 畫面繪製：共用小工具 ----------
type Ctx = CanvasRenderingContext2D;

function drawSegment(c: Ctx, s: Segment, color: string, width: number): void {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(s.x1, s.y1);
  c.lineTo(s.x2, s.y2);
  c.stroke();
}

function fillCircle(c: Ctx, x: number, y: number, r: number, color: string): void {
  c.fillStyle = color;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
}

function starPath(c: Ctx, x: number, y: number, r: number): void {
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const ang = -Math.PI / 2 + (Math.PI * i) / 5;
    if (i === 0) c.moveTo(x + Math.cos(ang) * rad, y + Math.sin(ang) * rad);
    else c.lineTo(x + Math.cos(ang) * rad, y + Math.sin(ang) * rad);
  }
  c.closePath();
}

function polygon(c: Ctx, pts: number[][]): void {
  c.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
  c.closePath();
}

// ---------- 畫面繪製：不會動的底圖（只畫一次，存起來重複使用） ----------
const staticLayer = document.createElement("canvas");
staticLayer.width = W * dpr;
staticLayer.height = H * dpr;

function buildStaticLayer(): void {
  const c = staticLayer.getContext("2d")!;
  c.scale(dpr, dpr);

  // 機台外殼
  c.fillStyle = "#070c0f";
  c.fillRect(0, 0, W, H);

  // 檯面範圍（圓弧頂＋直牆）
  c.save();
  c.beginPath();
  c.moveTo(17, H);
  c.lineTo(17, 240);
  c.arc(DOME.x, DOME.y, 223, Math.PI, Math.PI * 2);
  c.lineTo(463, H);
  c.closePath();
  c.clip();

  // 深色漸層底
  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, "#1a1740");
  bg.addColorStop(0.45, "#10243a");
  bg.addColorStop(1, "#08141a");
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);

  // 星雲色塊
  const nebulas = [
    { x: 110, y: 200, r: 190, color: "143, 123, 255" },
    { x: 330, y: 330, r: 200, color: "75, 227, 193" },
    { x: 150, y: 560, r: 210, color: "255, 93, 115" },
    { x: 340, y: 640, r: 170, color: "255, 184, 48" },
  ];
  for (const n of nebulas) {
    const grad = c.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
    grad.addColorStop(0, `rgba(${n.color}, 0.22)`);
    grad.addColorStop(1, `rgba(${n.color}, 0)`);
    c.fillStyle = grad;
    c.fillRect(0, 0, W, H);
  }

  // 星點
  for (let i = 0; i < 160; i++) {
    const x = 20 + ((i * 97 + (i % 7) * 31) % 440);
    const y = 20 + ((i * 173 + (i % 5) * 47) % 770);
    c.globalAlpha = 0.2 + ((i * 13) % 10) / 14;
    fillCircle(c, x, y, 0.5 + ((i * 7) % 10) / 9, i % 9 === 0 ? COLOR.amber : COLOR.text);
  }
  c.globalAlpha = 1;

  // 星座連線
  const constellations = [
    [[60, 440], [95, 400], [140, 420], [165, 385]],
    [[250, 420], [290, 395], [335, 425], [350, 470]],
    [[80, 90], [120, 70], [165, 85]],
  ];
  c.strokeStyle = "rgba(241, 234, 216, 0.22)";
  c.lineWidth = 1;
  for (const line of constellations) {
    c.beginPath();
    line.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.stroke();
    for (const [x, y] of line) fillCircle(c, x, y, 2, "rgba(241, 234, 216, 0.7)");
  }

  // 中央的行星與軌道
  c.strokeStyle = "rgba(75, 227, 193, 0.18)";
  c.lineWidth = 1.5;
  c.setLineDash([4, 7]);
  for (const r of [70, 104, 138]) {
    c.beginPath();
    c.arc(PLANET.x, PLANET.y, r, 0, Math.PI * 2);
    c.stroke();
  }
  c.setLineDash([]);

  // 行星環（後半）
  c.save();
  c.translate(PLANET.x, PLANET.y);
  c.rotate(-0.35);
  c.strokeStyle = "rgba(255, 184, 48, 0.55)";
  c.lineWidth = 5;
  c.beginPath();
  c.ellipse(0, 0, PLANET.r * 1.75, PLANET.r * 0.5, 0, Math.PI, Math.PI * 2);
  c.stroke();
  c.restore();

  // 行星本體
  const pg = c.createRadialGradient(PLANET.x - 12, PLANET.y - 12, 3, PLANET.x, PLANET.y, PLANET.r);
  pg.addColorStop(0, "#b7a8ff");
  pg.addColorStop(0.6, "#5b47c9");
  pg.addColorStop(1, "#251a66");
  fillCircle(c, PLANET.x, PLANET.y, PLANET.r, pg as unknown as string);
  c.save();
  c.beginPath();
  c.arc(PLANET.x, PLANET.y, PLANET.r, 0, Math.PI * 2);
  c.clip();
  c.strokeStyle = "rgba(255, 255, 255, 0.14)";
  c.lineWidth = 4;
  for (const dy of [-16, -3, 11, 22]) {
    c.beginPath();
    c.ellipse(PLANET.x, PLANET.y + dy, PLANET.r * 1.2, 7, -0.2, 0, Math.PI);
    c.stroke();
  }
  c.restore();

  // 行星環（前半）
  c.save();
  c.translate(PLANET.x, PLANET.y);
  c.rotate(-0.35);
  c.strokeStyle = "rgba(255, 208, 120, 0.9)";
  c.lineWidth = 5;
  c.beginPath();
  c.ellipse(0, 0, PLANET.r * 1.75, PLANET.r * 0.5, 0, 0, Math.PI);
  c.stroke();
  c.restore();

  // 發球道底色
  c.fillStyle = "rgba(0, 0, 0, 0.45)";
  c.fillRect(418, 240, 45, H);
  c.strokeStyle = "rgba(255, 184, 48, 0.35)";
  c.lineWidth = 2;
  for (let y = 300; y < 700; y += 40) {
    c.beginPath();
    c.moveTo(430, y + 10);
    c.lineTo(440, y);
    c.lineTo(450, y + 10);
    c.stroke();
  }

  // 底部左右的擋泥板
  const aprons = [
    [[51, 650], [104, 693], [118, 800], [51, 800]],
    [[372, 650], [319, 693], [305, 800], [372, 800]],
  ];
  for (const pts of aprons) {
    polygon(c, pts);
    const ag = c.createLinearGradient(0, 630, 0, 800);
    ag.addColorStop(0, "#1c2f52");
    ag.addColorStop(1, "#0b1424");
    c.fillStyle = ag;
    c.fill();
    c.strokeStyle = "rgba(255, 184, 48, 0.6)";
    c.lineWidth = 2;
    c.stroke();
  }
  c.fillStyle = COLOR.amber;
  c.font = `700 15px ${FONT}`;
  c.textAlign = "center";
  c.fillText("STAR", 83, 752);
  c.fillText("DUST", 340, 752);
  c.fillStyle = COLOR.muted;
  c.font = `11px ${FONT}`;
  c.fillText("Z ／ ←", 85, 774);
  c.fillText("／ ／ →", 338, 774);

  // 圓弧頂下方的標題字
  c.fillStyle = "rgba(241, 234, 216, 0.5)";
  c.font = `700 12px ${FONT}`;
  c.fillText("★ 點亮三顆星 ★", CENTER_X, 76);

  // 立牌標靶後方的底座
  c.fillStyle = "rgba(143, 123, 255, 0.18)";
  c.fillRect(19, 382, 8, 100);

  c.restore();

  // 牆壁：深色外框 → 金屬本體 → 亮邊
  for (const s of wallSegments) drawSegment(c, s, COLOR.wallDark, (s.t ?? WALL_T) + 4);
  for (const s of wallSegments) drawSegment(c, s, COLOR.wall, s.t ?? WALL_T);
  for (const s of wallSegments) drawSegment(c, s, "#5d95a6", (s.t ?? WALL_T) - 5);
  for (const s of wallSegments) drawSegment(c, s, COLOR.wallGlow, 1.5);

  // 小圓柱
  for (const p of posts) {
    fillCircle(c, p.x, p.y, p.r + 2, COLOR.wallDark);
    fillCircle(c, p.x, p.y, p.r, COLOR.mint);
    fillCircle(c, p.x - 1.5, p.y - 1.5, 1.5, "#ffffff");
  }
}

buildStaticLayer();

// ---------- 畫面繪製：會動、會亮的部分 ----------
let clock = 0; // 累計時間，用來做閃爍動畫

function drawChevrons(): void {
  // 指向星門的箭頭燈
  const blink = Math.floor(clock / 220) % 3;
  [296, 280, 264].forEach((y, i) => {
    g.strokeStyle = i === blink ? COLOR.mint : "rgba(75, 227, 193, 0.2)";
    g.lineWidth = 3;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(CENTER_X - 8, y + 6);
    g.lineTo(CENTER_X, y);
    g.lineTo(CENTER_X + 8, y + 6);
    g.stroke();
  });

  // 指向左右立牌標靶的箭頭燈（左排在左牆、右排在環形軌道內牆）
  const bankArrows = [
    { dir: -1, x0: 79, y: 432 },
    { dir: 1, x0: 326, y: 322 },
  ];
  for (const a of bankArrows) {
    [0, 1, 2].forEach((i) => {
      const x = a.x0 + a.dir * i * 12;
      g.strokeStyle = i === blink ? COLOR.violet : "rgba(143, 123, 255, 0.22)";
      g.beginPath();
      g.moveTo(x - a.dir * 6, a.y - 8);
      g.lineTo(x, a.y);
      g.lineTo(x - a.dir * 6, a.y + 8);
      g.stroke();
    });
  }

  // 環形軌道裡往上的箭頭燈
  [372, 348, 324, 300].forEach((y, i) => {
    const on = orbitFlash > 0 || i === Math.floor(clock / 180) % 4;
    g.strokeStyle = on ? COLOR.amber : "rgba(255, 184, 48, 0.2)";
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(385, y + 5);
    g.lineTo(391, y);
    g.lineTo(397, y + 5);
    g.stroke();
  });

  // 坡道入口下方的箭頭燈
  [452, 438].forEach((y, i) => {
    const on = i === Math.floor(clock / 260) % 2;
    g.strokeStyle = on ? COLOR.amber : "rgba(255, 184, 48, 0.2)";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(RAMP_PTS[0].x - 8, y + 6);
    g.lineTo(RAMP_PTS[0].x, y);
    g.lineTo(RAMP_PTS[0].x + 8, y + 6);
    g.stroke();
  });

  // 外側通道的護盾燈
  for (const x of [32, 391]) {
    g.shadowColor = COLOR.mint;
    g.shadowBlur = shield ? 14 : 0;
    fillCircle(g, x, 612, 9, shield ? COLOR.mint : "rgba(75, 227, 193, 0.14)");
    g.shadowBlur = 0;
    g.fillStyle = shield ? "#06231c" : "rgba(75, 227, 193, 0.5)";
    g.font = `700 11px ${FONT}`;
    g.textAlign = "center";
    g.fillText("盾", x, 616);
  }
}

function drawRamp(): void {
  // 半透明的坡道底板
  g.beginPath();
  rampRails.forEach((r, i) => (i === 0 ? g.moveTo(r.lx, r.ly) : g.lineTo(r.lx, r.ly)));
  for (let i = rampRails.length - 1; i >= 0; i--) g.lineTo(rampRails[i].rx, rampRails[i].ry);
  g.closePath();
  g.fillStyle = ramp.active ? "rgba(255, 184, 48, 0.2)" : "rgba(190, 215, 255, 0.13)";
  g.fill();

  // 橫向的支撐條
  g.strokeStyle = "rgba(190, 215, 255, 0.28)";
  g.lineWidth = 1.5;
  for (let i = 2; i < rampRails.length; i += 4) {
    const r = rampRails[i];
    g.beginPath();
    g.moveTo(r.lx, r.ly);
    g.lineTo(r.rx, r.ry);
    g.stroke();
  }

  // 左右兩條金屬軌道
  for (const side of ["l", "r"] as const) {
    for (const [color, width] of [
      ["rgba(5, 10, 12, 0.8)", 5],
      ["#c7d6e6", 2.5],
    ] as const) {
      g.strokeStyle = color;
      g.lineWidth = width;
      g.lineJoin = "round";
      g.beginPath();
      rampRails.forEach((r, i) => {
        const x = side === "l" ? r.lx : r.rx;
        const y = side === "l" ? r.ly : r.ry;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      });
      g.stroke();
    }
  }

  // 入口標示
  g.fillStyle = COLOR.amber;
  g.font = `700 11px ${FONT}`;
  g.textAlign = "center";
  g.fillText("坡道", RAMP_PTS[0].x, RAMP_PTS[0].y + 22);
}

function drawLetters(): void {
  g.font = `700 14px ${FONT}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  LETTERS.forEach((ch, i) => {
    const p = letterPos[i];
    const on = lettersFlash > 0 ? Math.floor(clock / 90) % 2 === 0 : i < lettersLit;
    g.shadowColor = COLOR.amber;
    g.shadowBlur = on ? 14 : 0;
    fillCircle(g, p.x, p.y, 11, on ? COLOR.amber : "rgba(10, 16, 19, 0.75)");
    g.shadowBlur = 0;
    g.strokeStyle = on ? "#fff3d0" : "rgba(255, 184, 48, 0.45)";
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(p.x, p.y, 11, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = on ? "#3a2500" : "rgba(255, 184, 48, 0.6)";
    g.fillText(ch, p.x, p.y + 1);
  });
  g.textBaseline = "alphabetic";
}

function drawTargets(): void {
  for (const t of targets) {
    const on = t.lit || bonusFlash > 0;
    fillCircle(g, t.x, t.y, t.r + 5, "rgba(10, 16, 19, 0.6)");
    g.shadowColor = COLOR.amber;
    g.shadowBlur = on ? 18 : 0;
    g.fillStyle = on ? COLOR.amber : "rgba(255, 184, 48, 0.12)";
    g.strokeStyle = COLOR.amber;
    g.lineWidth = 2;
    starPath(g, t.x, t.y, t.r);
    g.fill();
    g.stroke();
  }
  g.shadowBlur = 0;
}

function drawSaucer(): void {
  const active = saucer.flash > 0;
  const spin = clock / 300;
  g.shadowColor = COLOR.mint;
  g.shadowBlur = active ? 24 : 10;
  fillCircle(g, saucer.x, saucer.y, saucer.r + 4, active ? "#c9fff2" : COLOR.mint);
  g.shadowBlur = 0;
  fillCircle(g, saucer.x, saucer.y, saucer.r, "#03080a");
  // 旋轉的光點
  for (let i = 0; i < 6; i++) {
    const ang = spin + (Math.PI * 2 * i) / 6;
    fillCircle(g, saucer.x + Math.cos(ang) * (saucer.r - 4), saucer.y + Math.sin(ang) * (saucer.r - 4), 1.6, COLOR.mint);
  }
}

function drawEnergyRing(): void {
  // 行星周圍的一圈能量燈
  const doubling = doubleTime > 0;
  const lit = doubling ? Math.ceil((doubleTime / DOUBLE_MS) * ENERGY_MAX) : energy;
  const pulse = doubling && Math.floor(clock / 160) % 2 === 0;
  for (let i = 0; i < ENERGY_MAX; i++) {
    const ang = -Math.PI / 2 + (Math.PI * 2 * i) / ENERGY_MAX;
    const x = PLANET.x + Math.cos(ang) * 70;
    const y = PLANET.y + Math.sin(ang) * 70;
    const on = i < lit;
    const color = doubling ? (pulse ? "#ffffff" : COLOR.coral) : COLOR.mint;
    fillCircle(g, x, y, 6.5, "rgba(5, 10, 12, 0.8)");
    g.shadowColor = color;
    g.shadowBlur = on ? 12 : 0;
    fillCircle(g, x, y, 4.5, on ? color : "rgba(75, 227, 193, 0.16)");
    g.shadowBlur = 0;
  }
  if (doubling) {
    g.textAlign = "center";
    g.font = `700 16px ${FONT}`;
    g.strokeStyle = "rgba(0, 0, 0, 0.8)";
    g.lineWidth = 4;
    g.strokeText("×2", PLANET.x, PLANET.y + 6);
    g.fillStyle = "#ffffff";
    g.fillText("×2", PLANET.x, PLANET.y + 6);
  }
}

function drawSpinner(): void {
  // 兩端的支架
  const half = spinner.w / 2;
  fillCircle(g, spinner.x - half, spinner.y, 3.5, COLOR.wallGlow);
  fillCircle(g, spinner.x + half, spinner.y, 3.5, COLOR.wallGlow);
  // 轉動的板子：用高度變化表現翻轉
  const flip = Math.cos(spinner.angle);
  const h = Math.max(2, Math.abs(flip) * 16);
  g.shadowColor = COLOR.amber;
  g.shadowBlur = spinner.vel > 0 ? 14 : 4;
  g.fillStyle = flip >= 0 ? COLOR.amber : COLOR.coral;
  g.fillRect(spinner.x - half + 4, spinner.y - h / 2, spinner.w - 8, h);
  g.shadowBlur = 0;
  g.fillStyle = "rgba(0, 0, 0, 0.35)";
  g.fillRect(spinner.x - half + 4, spinner.y - 1, spinner.w - 8, 2);
}

function drawDropTargets(): void {
  for (const d of dropTargets) {
    if (d.down) {
      g.fillStyle = "rgba(143, 123, 255, 0.15)";
      g.fillRect(d.x - d.w / 2, d.y - d.h / 2, d.w, d.h);
      continue;
    }
    g.shadowColor = COLOR.violet;
    g.shadowBlur = 10;
    g.fillStyle = COLOR.violet;
    g.fillRect(d.x - d.w / 2, d.y - d.h / 2, d.w, d.h);
    g.shadowBlur = 0;
    g.fillStyle = "#e3dcff";
    g.fillRect(d.x - d.w / 2 + (d.bank === 0 ? d.w - 3 : 0), d.y - d.h / 2, 3, d.h);
  }
}

function drawBumpers(): void {
  for (const b of bumpers) {
    const hit = b.flash > 0;
    const r = b.r + (hit ? 3 : 0);
    g.shadowColor = COLOR.coral;
    g.shadowBlur = hit ? 30 : 10;
    fillCircle(g, b.x, b.y, r, hit ? "#ffd0d6" : COLOR.coral);
    g.shadowBlur = 0;

    // 外圈的小燈
    for (let i = 0; i < 10; i++) {
      const ang = (Math.PI * 2 * i) / 10 + clock / 900;
      fillCircle(g, b.x + Math.cos(ang) * (r - 4), b.y + Math.sin(ang) * (r - 4), 1.8, hit ? "#ffffff" : "#ffd0d6");
    }

    // 立體感的頂蓋
    const cap = g.createRadialGradient(b.x - 5, b.y - 5, 1, b.x, b.y, b.r * 0.68);
    cap.addColorStop(0, hit ? "#ffffff" : "#3a5868");
    cap.addColorStop(1, "#0f1c24");
    fillCircle(g, b.x, b.y, b.r * 0.68, cap as unknown as string);
    g.fillStyle = hit ? COLOR.text : COLOR.amber;
    starPath(g, b.x, b.y, b.r * 0.36);
    g.fill();
  }
}

function drawSlings(): void {
  for (const s of slings) {
    const hit = s.flash > 0;
    g.shadowColor = COLOR.mint;
    g.shadowBlur = hit ? 24 : 8;
    g.fillStyle = hit ? "#c9fff2" : "#14483f";
    g.strokeStyle = COLOR.mint;
    g.lineWidth = 3;
    g.lineJoin = "round";
    polygon(g, s.verts.map((v) => [v.x, v.y]));
    g.fill();
    g.stroke();
    g.shadowBlur = 0;

    // 彈射面上的亮條
    g.strokeStyle = hit ? "#ffffff" : COLOR.amber;
    g.lineWidth = 3;
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(s.verts[0].x + s.n.x * 1 + (s.verts[2].x - s.verts[0].x) * 0.15, s.verts[0].y + (s.verts[2].y - s.verts[0].y) * 0.15);
    g.lineTo(s.verts[0].x + (s.verts[2].x - s.verts[0].x) * 0.85, s.verts[0].y + (s.verts[2].y - s.verts[0].y) * 0.85);
    g.stroke();
  }
}

function drawFlippers(): void {
  for (const f of flippers) {
    const len = FLIP_LEN - FLIP_T;
    const ex = f.pivot.x + Math.cos(f.angle) * len;
    const ey = f.pivot.y + Math.sin(f.angle) * len;
    const line = { x1: f.pivot.x, y1: f.pivot.y, x2: ex, y2: ey };
    drawSegment(g, line, "#5a3600", FLIP_T + 3);
    g.shadowColor = COLOR.amber;
    g.shadowBlur = f.pressed ? 18 : 5;
    drawSegment(g, line, COLOR.amber, FLIP_T);
    g.shadowBlur = 0;
    drawSegment(g, line, "#ffe2a0", 4);
    fillCircle(g, f.pivot.x, f.pivot.y, 5, "#5a3600");
    fillCircle(g, f.pivot.x, f.pivot.y, 2.5, "#ffe2a0");
  }
}

function drawGate(): void {
  if (!gateClosed) return;
  drawSegment(g, GATE, COLOR.wallDark, WALL_T + 4);
  drawSegment(g, GATE, COLOR.wall, WALL_T);
  drawSegment(g, GATE, COLOR.amber, 2);
}

function drawPlunger(): void {
  // 發球彈簧：蓄力時往下縮
  const top = 746 + charge * 28;
  g.fillStyle = COLOR.coral;
  g.fillRect(LANE_X - 12, top, 24, 8);
  g.strokeStyle = "#aeb9c0";
  g.lineWidth = 2;
  g.beginPath();
  for (let y = top + 8, i = 0; y < H; y += 6, i++) {
    g.lineTo(LANE_X + (i % 2 === 0 ? -6 : 6), y);
  }
  g.stroke();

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

  // 拖曳的殘影
  trail.forEach((p, i) => {
    g.globalAlpha = ((i + 1) / trail.length) * 0.25;
    fillCircle(g, p.x, p.y, BALL_R * (0.4 + (0.6 * (i + 1)) / trail.length), "#cfe9f5");
  });
  g.globalAlpha = 1;

  const { x, y } = ball.position;
  const grad = g.createRadialGradient(x - 3, y - 3, 1, x, y, BALL_R);
  grad.addColorStop(0, "#ffffff");
  grad.addColorStop(0.6, "#c2d0d8");
  grad.addColorStop(1, "#6f8590");
  g.shadowColor = "#ffffff";
  g.shadowBlur = 10;
  fillCircle(g, x, y, BALL_R, grad as unknown as string);
  g.shadowBlur = 0;
}

function drawEffects(dt: number): void {
  // 火花
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    if (s.life <= 0) {
      sparks.splice(i, 1);
      continue;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.vy += 0.0004 * dt;
    g.globalAlpha = Math.min(1, s.life / 300);
    fillCircle(g, s.x, s.y, 2, s.color);
  }
  g.globalAlpha = 1;

  // 往上飄的得分數字
  g.textAlign = "center";
  g.font = `700 15px ${FONT}`;
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.life -= dt;
    if (p.life <= 0) {
      popups.splice(i, 1);
      continue;
    }
    p.y -= dt * 0.035;
    g.globalAlpha = Math.min(1, p.life / 300);
    g.strokeStyle = "rgba(0, 0, 0, 0.7)";
    g.lineWidth = 3;
    g.strokeText(p.text, p.x, p.y);
    g.fillStyle = p.color;
    g.fillText(p.text, p.x, p.y);
  }
  g.globalAlpha = 1;

  // 大獎橫幅
  if (banner.life > 0) {
    banner.life -= dt;
    g.globalAlpha = Math.min(1, banner.life / 400);
    g.fillStyle = "rgba(5, 10, 12, 0.8)";
    g.fillRect(40, 392, 342, 40);
    g.strokeStyle = COLOR.amber;
    g.lineWidth = 2;
    g.strokeRect(40, 392, 342, 40);
    g.fillStyle = COLOR.amber;
    g.font = `700 20px ${FONT}`;
    g.fillText(banner.text, CENTER_X, 419);
    g.globalAlpha = 1;
  }
}

function drawHint(): void {
  if (state !== "ready" || !ballInLane() || charging) return;
  g.textAlign = "center";
  g.fillStyle = "rgba(5, 10, 12, 0.75)";
  g.fillRect(60, 388, 302, 50);
  g.fillStyle = COLOR.text;
  g.font = `700 17px ${FONT}`;
  g.fillText("按住空白鍵蓄力，放開發球", CENTER_X, 410);
  g.font = `13px ${FONT}`;
  g.fillStyle = COLOR.muted;
  g.fillText("手機：按住檯面再放開", CENTER_X, 430);
}

function draw(dt: number): void {
  clock += dt;

  // 搖晃機台時讓整個檯面晃一下
  if (shake > 0) {
    shake = Math.max(0, shake - dt);
    const amp = shake / 40;
    canvas.style.transform =
      shake > 0 ? `translate(${(Math.sin(clock / 14) * amp).toFixed(1)}px, ${(-amp * 0.6).toFixed(1)}px)` : "";
  }

  // 發光效果倒數
  for (const b of bumpers) b.flash = Math.max(0, b.flash - dt);
  for (const s of slings) s.flash = Math.max(0, s.flash - dt);
  bonusFlash = Math.max(0, bonusFlash - dt);
  lettersFlash = Math.max(0, lettersFlash - dt);
  saucer.flash = Math.max(0, saucer.flash - dt);
  orbitFlash = Math.max(0, orbitFlash - dt);

  // 記錄球的殘影位置
  if (state !== "gameover") {
    trail.push({ x: ball.position.x, y: ball.position.y });
    if (trail.length > 8) trail.shift();
  }

  g.drawImage(staticLayer, 0, 0, W, H);
  renderPanel();
  drawChevrons();
  drawEnergyRing();
  drawSpinner();
  drawLetters();
  drawTargets();
  drawSaucer();
  drawDropTargets();
  drawGate();
  drawSlings();
  drawBumpers();
  drawPlunger();
  drawFlippers();
  // 球在檯面上時畫在坡道下方，在坡道上時畫在坡道上方
  if (!ramp.active) drawBall();
  drawRamp();
  if (ramp.active) drawBall();
  drawEffects(dt);
  drawHint();

  // 機台傾斜的警示字
  if (tilted && state === "playing" && Math.floor(clock / 300) % 2 === 0) {
    g.textAlign = "center";
    g.font = `700 22px ${FONT}`;
    g.fillStyle = COLOR.coral;
    g.fillText("TILT 傾斜", CENTER_X, 660);
  }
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

function isNudgeKey(e: KeyboardEvent): boolean {
  return e.code === "KeyX" || e.code === "ArrowUp";
}

window.addEventListener("keydown", (e) => {
  const isGameKey = isLeftKey(e) || isRightKey(e) || isNudgeKey(e) || e.code === "Space";
  if (!isGameKey) return;
  // 焦點在按鈕上時，空白鍵保留給按鈕使用
  if (e.code === "Space" && e.target instanceof HTMLButtonElement) return;
  e.preventDefault();
  if (e.repeat) return;
  unlockAudio();
  if (isLeftKey(e)) pressFlipper(leftFlipper, true);
  else if (isRightKey(e)) pressFlipper(rightFlipper, true);
  else if (isNudgeKey(e)) nudge();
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

// 用 pointerdown 才能在另一隻手指按著擋板時也立刻反應；鍵盤操作按鈕時走 click
nudgeBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  unlockAudio();
  nudge();
});
nudgeBtn.addEventListener("click", (e) => {
  if (e.detail === 0) nudge();
  nudgeBtn.blur();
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
    info: () => ({
      x: Math.round(ball.position.x),
      y: Math.round(ball.position.y),
      state,
      score,
      ballsLeft,
      rank,
      shield,
      tilted,
      onRamp: ramp.active,
      energy,
      doubleTime: Math.round(doubleTime),
      mission: mission ? `${mission.def.name} ${mission.progress}/${mission.def.goal}` : null,
    }),
  };
}

// ---------- 開始 ----------
newGame();
requestAnimationFrame(frame);
