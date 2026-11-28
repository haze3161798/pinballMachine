// ===== 音效：用瀏覽器內建的 Web Audio API 合成提示音，不需要音效檔 =====

let ctx: AudioContext | null = null;
let muted = false;

/** 第一次按鍵或觸控時才建立音訊，避免被瀏覽器擋下 */
export function unlockAudio(): void {
  if (!ctx) {
    try {
      ctx = new AudioContext();
    } catch {
      ctx = null;
    }
  }
  if (ctx && ctx.state === "suspended") {
    void ctx.resume();
  }
}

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
  if (muted || !ctx) return;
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
