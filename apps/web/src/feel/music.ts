import { useEffect } from 'react';
import { getFeelSettings, musicOutput, subscribeFeel } from './feel';

/**
 * 対戦中の BGM。Web Audio でその場で合成する（音声ファイルなし。つなぎ目のすき間も出ない）。
 * 紹介動画の曲と同じ作り：120BPM・イ短調（Am → F → C → G）、ベース・アルペジオ・ドラム・メロディ。
 * 8小節で一回り（前半4小節はメロディあり、後半4小節はメロディなしで聞き疲れしにくくする）。
 * 少し先（LOOKAHEAD 秒）までの音を前もって予約していく。
 * 試合が終わったら、フィナーレ（約6秒）を1回だけ鳴らす（1位は明るいファンファーレ、それ以外は温かい締め）。
 * タイトル・チュートリアルなど対戦の外では、同じ曲の落ち着いた版（96BPM・ドラムなし・柔らかい音色）を流す。
 */

/** 8分音符の長さ（秒）。120BPM */
export const EIGHTH = 0.25;
/** 一回りの8分音符の数（8小節） */
export const LOOP_EIGHTHS = 64;

export type MusicNote =
  | {
      readonly kind: 'tone';
      readonly at: number;
      readonly freq: number;
      readonly dur: number;
      readonly wave: OscillatorType;
      readonly gain: number;
      /** 立ち上がりの秒（なければ 0.005 秒ではっきり鳴らす） */
      readonly attack?: number;
    }
  | { readonly kind: 'kick' | 'snare' | 'hat' | 'crash'; readonly at: number; readonly gain: number };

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

// ---------- 落ち着いた版（タイトル・チュートリアル） ----------

/** 落ち着いた版の8分音符の長さ（秒）。96BPM */
export const CALM_EIGHTH = 60 / 96 / 2;
const CALM_BAR = CALM_EIGHTH * 8;

/**
 * 落ち着いた版の k 番目の8分音符で鳴らす音。対戦曲と同じコード・メロディで、ドラムを抜いて柔らかくする。
 * パッド（小節いっぱいの和音）・2分音符のベース・余韻の長いアルペジオ・三角波のメロディとこだま。
 * 前半4小節はメロディ、後半4小節はメロディの代わりに小さなハイハットを裏拍に。
 */
export function calmEighthNotes(k: number): MusicNote[] {
  const i = ((k % LOOP_EIGHTHS) + LOOP_EIGHTHS) % LOOP_EIGHTHS;
  const bar = Math.floor(i / 8) % 4;
  const pos = i % 8;
  const withMelody = i < LOOP_EIGHTHS / 2;
  const [root, notes] = CHORDS[bar]!;
  const out: MusicNote[] = [];
  const t = (semis: number, dur: number, wave: OscillatorType, gain: number, attack: number, at = 0): MusicNote => ({
    kind: 'tone',
    at,
    freq: hz(semis),
    dur,
    wave,
    gain,
    attack,
  });
  if (pos === 0) {
    for (const n of notes) out.push(t(root + 24 + n, CALM_BAR * 1.1, 'sine', 0.035, 0.35));
    out.push(t(root, (CALM_BAR / 2) * 0.95, 'sine', 0.2, 0.02));
  }
  if (pos === 4) out.push(t(root + 7, (CALM_BAR / 2) * 0.95, 'sine', 0.16, 0.02));
  out.push(t(root + 36 + [notes[0]!, notes[1]!, notes[2]!, notes[1]! + 12][pos % 4]!, 0.5, 'triangle', 0.035, 0.01));
  const m = withMelody ? MELODY[bar]![pos] : null;
  if (m !== null && m !== undefined) {
    out.push(t(m, 0.45, 'triangle', 0.075, 0.015));
    out.push(t(m, 0.4, 'triangle', 0.025, 0.015, CALM_EIGHTH * 1.5));
  }
  if (!withMelody && pos % 2 === 1) out.push({ kind: 'hat', at: 0, gain: 0.02 });
  return out;
}

// ---------- フィナーレ ----------

const tone = (at: number, semis: number, dur: number, wave: OscillatorType, gain: number): MusicNote => ({ kind: 'tone', at, freq: hz(semis), dur, wave, gain });

/**
 * 試合が終わったときに1回だけ鳴らす曲（at は頭からの秒）。対戦の BGM と同じ 120BPM の音色。
 * win（1位）：F → G → A（長調）と駆け上がるファンファーレ。それ以外：F → G → C の温かい締め。
 */
export function finaleNotes(win: boolean): MusicNote[] {
  const out: MusicNote[] = [];
  // 2つのコードを1秒ずつ（ベース・16分のアルペジオ・メロディ）
  const lead: [number, number[], number[]][] = [
    [-28, [0, 4, 7], win ? [15, 12, 8, 12] : [12, 8, 3, 8]], // F
    [-26, [0, 4, 7], win ? [17, 14, 10, 14] : [14, 10, 5, 10]], // G
  ];
  lead.forEach(([root, notes, melody], c) => {
    const t0 = c * 1.0;
    out.push({ kind: 'kick', at: t0, gain: 0.42 });
    out.push({ kind: 'kick', at: t0 + 0.5, gain: 0.36 });
    out.push(tone(t0, root, 0.45, 'triangle', 0.24), tone(t0 + 0.5, root + 12, 0.45, 'triangle', 0.22));
    for (let i = 0; i < 8; i++) out.push(tone(t0 + i * 0.125, root + 36 + [notes[0]!, notes[1]!, notes[2]!, notes[1]! + 12][i % 4]!, 0.1, 'triangle', 0.05));
    melody.forEach((m, i) => {
      out.push(tone(t0 + i * 0.25, m, 0.22, 'square', 0.05));
      out.push(tone(t0 + i * 0.25, m + 12, 0.12, 'sine', 0.02));
    });
  });
  if (win) {
    out.push({ kind: 'crash', at: 0, gain: 0.12 });
    // スネアの連打で盛り上げる（2.0〜2.5秒）
    for (let i = 0; i < 8; i++) out.push({ kind: 'snare', at: 2 + i * 0.0625, gain: 0.06 + i * 0.015 });
    // 2.5秒：イ長調の和音でしめる。メロディは A → C# → E → A と駆け上がる
    const end = 2.5;
    out.push({ kind: 'kick', at: end, gain: 0.5 }, { kind: 'crash', at: end, gain: 0.16 });
    for (const s of [-24, -12, -8, -5, 0]) out.push(tone(end, s, 3.2, 'triangle', 0.08));
    out.push(tone(end, -36, 3.2, 'sine', 0.2));
    [12, 16, 19, 24].forEach((m, i) => {
      out.push(tone(end + i * 0.12, m, i === 3 ? 2.6 : 0.3, 'square', 0.05));
      out.push(tone(end + i * 0.12, m, i === 3 ? 3.0 : 0.35, 'triangle', 0.07));
    });
  } else {
    // 2.0秒：ハ長調の和音でおだやかにしめる
    const end = 2.0;
    out.push({ kind: 'kick', at: end, gain: 0.4 }, { kind: 'crash', at: end, gain: 0.08 });
    for (const s of [-21, -9, -5, -2, 3]) out.push(tone(end, s, 3.4, 'triangle', 0.075));
    out.push(tone(end, -33, 3.4, 'sine', 0.18));
    [7, 10, 15].forEach((m, i) => out.push(tone(end + i * 0.18, m, i === 2 ? 2.8 : 0.4, 'triangle', 0.07)));
  }
  return out;
}

// ---------- 再生 ----------

/** どれだけ先まで予約しておくか（秒） */
const LOOKAHEAD = 0.3;
const TICK_MS = 50;
const FADE_IN = 0.6;
const FADE_OUT = 0.9;

/** 音を鳴らす先（対戦の BGM とフィナーレで共通） */
interface Voice {
  readonly ctx: AudioContext;
  readonly gain: GainNode;
  readonly noise: AudioBuffer;
}

/** 流す曲：対戦の BGM／落ち着いた版 */
export type MusicTrack = 'battle' | 'calm';

const SCORES: Record<MusicTrack, { readonly notes: (k: number) => MusicNote[]; readonly eighth: number }> = {
  battle: { notes: eighthNotes, eighth: EIGHTH },
  calm: { notes: calmEighthNotes, eighth: CALM_EIGHTH },
};

interface Session extends Voice {
  readonly track: MusicTrack;
  readonly timer: ReturnType<typeof setInterval>;
  k: number;
  next: number;
}

let session: Session | null = null;
/** 対戦の外の画面で流す曲（アプリが決める） */
let base: MusicTrack | null = null;
/** 対戦の画面がある間は、その画面が決める（'silent' は何も流さない：一時停止中・試合のあとのフィナーレ） */
let override: MusicTrack | 'silent' | null = null;

function wantedTrack(): MusicTrack | null {
  if (override) return override === 'silent' ? null : override;
  return base;
}
let noiseCache: { ctx: AudioContext; buf: AudioBuffer } | null = null;

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseCache?.ctx === ctx) return noiseCache.buf;
  const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  noiseCache = { ctx, buf };
  return buf;
}

function play(s: Voice, n: MusicNote, t: number): void {
  const { ctx } = s;
  const at = t + n.at;
  const g = ctx.createGain();
  g.connect(s.gain);
  if (n.kind === 'tone') {
    const osc = ctx.createOscillator();
    osc.type = n.wave;
    osc.frequency.setValueAtTime(n.freq, at);
    g.gain.setValueAtTime(0.0001, at);
    // ゆっくり立ち上げる音（パッドなど）は直線で上げる（指数だと最後に急に大きくなる）
    if (n.attack && n.attack > 0.005) g.gain.linearRampToValueAtTime(n.gain, at + n.attack);
    else g.gain.exponentialRampToValueAtTime(n.gain, at + 0.005);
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
  if (n.kind === 'crash') {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4500;
    src.connect(hp).connect(g);
    g.gain.setValueAtTime(n.gain * 2, at);
    g.gain.setTargetAtTime(0.0001, at, 0.35);
    src.start(at, 0, 1);
    return;
  }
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
  const score = SCORES[s.track];
  while (s.next < s.ctx.currentTime + LOOKAHEAD) {
    for (const n of score.notes(s.k)) play(s, n, s.next);
    s.k += 1;
    s.next += score.eighth;
  }
}

/** 鳴っているフィナーレ（対戦の BGM が始まったら消す） */
let finale: GainNode | null = null;

function fadeFinale(): void {
  const g = finale;
  if (!g) return;
  finale = null;
  const now = g.context.currentTime;
  g.gain.cancelScheduledValues(now);
  g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), now);
  g.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
  setTimeout(() => g.disconnect(), 700);
}

/** 試合が終わったときのフィナーレを1回鳴らす（BGM がオフなら鳴らさない） */
export function playFinale(win: boolean): void {
  end(0.25);
  fadeFinale();
  const out = musicOutput();
  if (!out || (typeof document !== 'undefined' && document.hidden)) return;
  const { ctx, bus } = out;
  const gain = ctx.createGain();
  gain.connect(bus);
  finale = gain;
  const voice: Voice = { ctx, gain, noise: noiseBuffer(ctx) };
  const t = ctx.currentTime + 0.05;
  for (const n of finaleNotes(win)) play(voice, n, t);
  setTimeout(() => {
    if (finale === gain) finale = null;
    gain.disconnect();
  }, 7000);
}

/** finished になったら（少し待って、ゴールのファンファーレと重ならないように）フィナーレを1回鳴らす */
export function useFinaleMusic(finished: boolean, win: boolean): void {
  useEffect(() => {
    if (!finished) return;
    const id = setTimeout(() => playFinale(win), FINALE_DELAY_MS);
    return () => clearTimeout(id);
  }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps
}
/** 試合が終わってからフィナーレを鳴らすまで */
const FINALE_DELAY_MS = 700;

/** 流すべき曲に合わせる（違う曲が流れていれば、ふわっと消してから流し直す） */
function sync(): void {
  const track = wantedTrack();
  if (session && session.track !== track) end();
  if (track) begin(track);
}

function begin(track: MusicTrack): void {
  if (session || (typeof document !== 'undefined' && document.hidden)) return;
  // まだ一度も操作していないページでは音を出せない（ブラウザの決まり）。最初のタップ・キーで流し始める
  if (typeof navigator !== 'undefined' && navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  const out = musicOutput();
  if (!out) return;
  const { ctx, bus } = out;
  fadeFinale();
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.gain.exponentialRampToValueAtTime(1, ctx.currentTime + FADE_IN);
  gain.connect(bus);
  session = { ctx, gain, track, noise: noiseBuffer(ctx), timer: setInterval(tick, TICK_MS), k: 0, next: ctx.currentTime + 0.08 };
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

/**
 * 対戦の画面：active の間だけ対戦の BGM を流す。画面がある間は、active でなくても落ち着いた版は流さない
 * （一時停止中・試合のあとのフィナーレと結果）。画面を離れたら、アプリの曲（落ち着いた版）に戻す
 */
export function useBattleMusic(active: boolean): void {
  useEffect(() => {
    override = active ? 'battle' : 'silent';
    sync();
  }, [active]);
  useEffect(
    () => () => {
      override = null;
      sync();
    },
    [],
  );
}

/** 対戦の外の画面：active の間、落ち着いた版を流す（対戦の画面があればそちらが優先） */
export function useCalmMusic(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    base = 'calm';
    sync();
    return () => {
      base = null;
      sync();
    };
  }, [active]);
}

if (typeof document !== 'undefined') {
  // 別のタブ・画面を消したら止め、戻ったら最初から流し直す（裏ではタイマーが遅れて音が崩れるため）
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) end(0.2);
    else sync();
  });
  // BGM・効果音の設定が変わったら合わせる。iOS の初回の操作で音が出せるようになったときも流し始める
  subscribeFeel(() => {
    if (getFeelSettings().music) sync();
    else end(0.3);
  });
  // 最初の操作で音が出せるようになったら流し始める（タイトルは開いた直後は鳴らせない）
  document.addEventListener('pointerdown', () => sync(), { capture: true, passive: true });
  document.addEventListener('keydown', () => sync(), { capture: true, passive: true });
}
