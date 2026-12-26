// ===== 音效：用瀏覽器內建的 Web Audio API 合成提示音，不需要音效檔 =====

let ctx: AudioContext | null = null;
let muted = false;

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };
type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

// iPhone 靜音鍵打開時 Web Audio 會被靜音；同時播放一段無聲的 <audio>，
// 系統就會把頁面當成「播放媒體」，音效照常發出（LINE 等內建瀏覽器也適用）
let silentEl: HTMLAudioElement | null = null;

function makeSilentWavUrl(): string {
  const samples = 4000; // 8000Hz、0.5 秒、8-bit 單聲道
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + samples, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  str(36, "data");
  v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

function playSilentElement(): void {
  if (document.hidden) return;
  try {
    if (!silentEl) {
      silentEl = document.createElement("audio");
      silentEl.src = makeSilentWavUrl();
      silentEl.loop = true;
      silentEl.setAttribute("playsinline", "");
      silentEl.setAttribute("webkit-playsinline", "");
      silentEl.preload = "auto";
    }
    if (silentEl.paused) void silentEl.play().catch(() => {});
  } catch {
    // 忽略
  }
}

/** 第一次按鍵或觸控時才建立音訊，避免被瀏覽器擋下 */
export function unlockAudio(): void {
  playSilentElement();
  if (!ctx) {
    try {
      // iOS 17 以上：當成「播放媒體」，iPhone 靜音鍵打開時也有聲音
      const nav = navigator as AudioSessionNavigator;
      if (nav.audioSession) nav.audioSession.type = "playback";
      const Ctor = window.AudioContext ?? (window as AudioWindow).webkitAudioContext;
      ctx = Ctor ? new Ctor() : null;
    } catch {
      ctx = null;
    }
  }
  // 已經在播放就不用處理（iOS 切到背景再回來時會變成 "interrupted"，要重新啟動）
  if (!ctx || ctx.state === "running") return;
  void ctx.resume().catch(() => {});
  // 舊版 iOS 要在使用者操作當下真的播放一段聲音，才會解鎖
  try {
    const src = ctx.createBufferSource();
    src.buffer = ctx.createBuffer(1, 1, 22050);
    src.connect(ctx.destination);
    src.start(0);
  } catch {
    // 忽略，下次操作再試
  }
}

// 手機上 pointerdown 不算「使用者操作」，要等手指放開（touchend / pointerup）
// 或 click 才能解鎖音訊，所以在整個頁面監聽這些事件
for (const type of ["touchend", "pointerup", "click", "keydown"] as const) {
  window.addEventListener(type, unlockAudio, { capture: true, passive: true });
}
// 從背景切回來時重新啟動
document.addEventListener("visibilitychange", () => {
  // 切到背景時停掉無聲音軌，避免一直佔用媒體播放
  if (document.hidden) {
    silentEl?.pause();
    return;
  }
  if (ctx && ctx.state !== "running") {
    void ctx.resume().catch(() => {});
  }
});

export function setMuted(value: boolean): void {
  muted = value;
}

export function isMuted(): boolean {
  return muted;
}

/** 播放一個短音：起始頻率、結束頻率、長度（秒）、波形、音量 */
function tone(
  from: number,
  to: number,
  duration: number,
  type: OscillatorType,
  volume: number,
): void {
  if (muted || !ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), now + duration);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export const sfx = {
  bumper: () => tone(520, 880, 0.12, "square", 0.07),
  sling: () => tone(300, 600, 0.09, "sawtooth", 0.06),
  flipper: () => tone(160, 90, 0.06, "triangle", 0.12),
  launch: () => tone(180, 700, 0.25, "sawtooth", 0.07),
  spin: () => tone(1400, 1100, 0.03, "square", 0.03),
  drop: () => tone(240, 120, 0.1, "square", 0.08),
  hole: () => tone(300, 1200, 0.5, "sine", 0.09),
  target: () => tone(900, 1300, 0.15, "sine", 0.1),
  bonus: () => {
    tone(660, 660, 0.12, "square", 0.07);
    setTimeout(() => tone(880, 880, 0.12, "square", 0.07), 120);
    setTimeout(() => tone(1320, 1320, 0.25, "square", 0.07), 240);
  },
  drain: () => tone(400, 70, 0.6, "sawtooth", 0.08),
};
