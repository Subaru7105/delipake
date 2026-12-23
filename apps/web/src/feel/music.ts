import { useEffect } from 'react';
import { getFeelSettings, musicOutput, subscribeFeel } from './feel';

/**
 * 対戦中の BGM。Web Audio でその場で合成する（音声ファイルなし。つなぎ目のすき間も出ない）。
 * 紹介動画の曲と同じ作り：120BPM・イ短調（Am → F → C → G）、ベース・アルペジオ・ドラム・メロディ。
 * 8小節で一回り（前半4小節はメロディあり、後半4小節はメロディなしで聞き疲れしにくくする）。
 * 少し先（LOOKAHEAD 秒）までの音を前もって予約していく。
 */

/** 8分音符の長さ（秒）。120BPM */
export const EIGHTH = 0.25;
/** 一回りの8分音符の数（8小節） */
export const LOOP_EIGHTHS = 64;

export type MusicNote =
  | { readonly kind: 'tone'; readonly at: number; readonly freq: number; readonly dur: number; readonly wave: OscillatorType; readonly gain: number }
  | { readonly kind: 'kick' | 'snare' | 'hat'; readonly at: number; readonly gain: number };

const hz = (semisFromA4: number): number => 440 * 2 ** (semisFromA4 / 12);

/** 各小節のコード：ルート（A4 からの半音）と構成音 */
const CHORDS: readonly (readonly [number, readonly number[]])[] = [
  [-24, [0, 3, 7]], // Am
  [-28, [0, 4, 7]], // F
  [-21, [0, 4, 7]], // C
  [-26, [0, 4, 7]], // G
];
/** メロディ（小節ごとに8分音符8つ。null は休み。A4 からの半音） */
const MELODY: readonly (readonly (number | null)[])[] = [
  [7, null, 12, null, 10, 7, null, 5],
  [3, null, 8, null, 7, 3, null, 0],
  [7, null, 10, null, 12, 10, null, 7],
  [5, null, 10, null, 14, 12, 10, null],
];

/** k 番目の8分音符で鳴らす音（at はその8分音符の頭からの秒） */
export function eighthNotes(k: number): MusicNote[] {
  const i = ((k % LOOP_EIGHTHS) + LOOP_EIGHTHS) % LOOP_EIGHTHS;
  const bar = Math.floor(i / 8) % 4;
  const pos = i % 8;
  const withMelody = i < LOOP_EIGHTHS / 2;
  const [root, notes] = CHORDS[bar]!;
  const out: MusicNote[] = [];
  // ベース（8分。ルートとオクターブ上を交互に）
  const bass = hz(root + (pos % 2 ? 12 : 0));
  out.push({ kind: 'tone', at: 0, freq: bass, dur: 0.2, wave: 'triangle', gain: 0.22 });
  out.push({ kind: 'tone', at: 0, freq: bass, dur: 0.12, wave: 'square', gain: 0.035 });
  // アルペジオ（16分）
  for (let h = 0; h < 2; h++) {
    const idx = (pos * 2 + h) % 4;
    const semis = [notes[0]!, notes[1]!, notes[2]!, notes[1]! + 12][idx]!;
    out.push({ kind: 'tone', at: (h * EIGHTH) / 2, freq: hz(root + 36 + semis), dur: 0.09, wave: 'triangle', gain: 0.05 });
  }
  // ドラム：キックは拍ごと、スネアは2・4拍目、ハイハットは8分と16分の裏
  if (pos % 2 === 0) out.push({ kind: 'kick', at: 0, gain: 0.42 });
  if (pos === 2 || pos === 6) out.push({ kind: 'snare', at: 0, gain: 0.16 });
  out.push({ kind: 'hat', at: 0, gain: 0.025 });
  out.push({ kind: 'hat', at: EIGHTH / 2, gain: 0.05 });
  // メロディ
  const m = withMelody ? MELODY[bar]![pos] : null;
  if (m !== null && m !== undefined) {
    out.push({ kind: 'tone', at: 0, freq: hz(m), dur: 0.2, wave: 'square', gain: 0.05 });
    out.push({ kind: 'tone', at: 0, freq: hz(m) * 2, dur: 0.12, wave: 'sine', gain: 0.02 });
  }
  return out;
}

// ---------- 再生 ----------

/** どれだけ先まで予約しておくか（秒） */
const LOOKAHEAD = 0.3;
const TICK_MS = 50;
const FADE_IN = 0.6;
const FADE_OUT = 0.9;

interface Session {
  readonly ctx: AudioContext;
  readonly gain: GainNode;
  readonly noise: AudioBuffer;
  readonly timer: ReturnType<typeof setInterval>;
  k: number;
  next: number;
}

let session: Session | null = null;
/** 対戦の画面が BGM を求めているか */
let wanted = false;
let noiseCache: { ctx: AudioContext; buf: AudioBuffer } | null = null;

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseCache?.ctx === ctx) return noiseCache.buf;
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseCache = { ctx, buf };
  return buf;
}

function play(s: Session, n: MusicNote, t: number): void {
  const { ctx } = s;
  const at = t + n.at;
  const g = ctx.createGain();
  g.connect(s.gain);
  if (n.kind === 'tone') {
    const osc = ctx.createOscillator();
    osc.type = n.wave;
    osc.frequency.setValueAtTime(n.freq, at);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(n.gain, at + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, at + n.dur);
    osc.connect(g);
    osc.start(at);
    osc.stop(at + n.dur + 0.02);
    return;
  }
  if (n.kind === 'kick') {
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(130, at);
    osc.frequency.exponentialRampToValueAtTime(42, at + 0.22);
    g.gain.setValueAtTime(n.gain, at);
    g.gain.setTargetAtTime(0.0001, at, 0.07);
    osc.connect(g);
    osc.start(at);
    osc.stop(at + 0.3);
    return;
  }
  // スネア・ハイハット：ノイズ（ハイハットは高い音だけ通す）
  const src = ctx.createBufferSource();
  src.buffer = s.noise;
  const offset = Math.random() * 0.8;
  if (n.kind === 'hat') {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7000;
    src.connect(hp).connect(g);
    g.gain.setValueAtTime(n.gain * 2.2, at);
    g.gain.setTargetAtTime(0.0001, at, 0.009);
    src.start(at, offset, 0.05);
    return;
  }
  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(190, at);
  body.frequency.exponentialRampToValueAtTime(150, at + 0.14);
  const bg = ctx.createGain();
  bg.gain.setValueAtTime(n.gain * 0.6, at);
  bg.gain.setTargetAtTime(0.0001, at, 0.03);
  body.connect(bg).connect(s.gain);
  body.start(at);
  body.stop(at + 0.18);
  src.connect(g);
  g.gain.setValueAtTime(n.gain * 0.7, at);
  g.gain.setTargetAtTime(0.0001, at, 0.035);
  src.start(at, offset, 0.16);
}

function tick(): void {
  const s = session;
  if (!s) return;
  // 端末が音を止めていた間（iOS の解除前など）に遅れた分は、今から鳴らし直す
  if (s.next < s.ctx.currentTime) s.next = s.ctx.currentTime + 0.05;
  while (s.next < s.ctx.currentTime + LOOKAHEAD) {
    for (const n of eighthNotes(s.k)) play(s, n, s.next);
    s.k += 1;
    s.next += EIGHTH;
  }
}

function begin(): void {
  if (session || !wanted || (typeof document !== 'undefined' && document.hidden)) return;
  const out = musicOutput();
  if (!out) return;
  const { ctx, bus } = out;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(1, ctx.currentTime + FADE_IN);
  gain.connect(bus);
  session = { ctx, gain, noise: noiseBuffer(ctx), timer: setInterval(tick, TICK_MS), k: 0, next: ctx.currentTime + 0.08 };
  tick();
}

function end(fade = FADE_OUT): void {
  const s = session;
  if (!s) return;
  session = null;
  clearInterval(s.timer);
  const now = s.ctx.currentTime;
  s.gain.gain.cancelScheduledValues(now);
  s.gain.gain.setValueAtTime(Math.max(0.0001, s.gain.gain.value), now);
  s.gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
  setTimeout(() => s.gain.disconnect(), (fade + 0.4) * 1000);
}

/** active の間だけ対戦の BGM を流す（画面を離れたら止める） */
export function useBattleMusic(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    startBattleMusic();
    return () => stopBattleMusic();
  }, [active]);
}

/** 対戦の BGM を流す（すでに流れていれば何もしない） */
export function startBattleMusic(): void {
  wanted = true;
  begin();
}

/** 対戦の BGM を止める（ふわっと消す） */
export function stopBattleMusic(): void {
  wanted = false;
  end();
}

if (typeof document !== 'undefined') {
  // 別のタブ・画面を消したら止め、戻ったら最初から流し直す（裏ではタイマーが遅れて音が崩れるため）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) end(0.2);
    else begin();
  });
  // BGM・効果音の設定が変わったら合わせる。iOS の初回の操作で音が出せるようになったときも流し始める
  subscribeFeel(() => {
    if (getFeelSettings().music) begin();
    else end(0.3);
  });
  document.addEventListener('pointerdown', () => begin(), { capture: true, passive: true });
}
