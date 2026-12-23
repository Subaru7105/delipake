/**
 * 手ざわり（効果音と触感）。
 * - 効果音：Web Audio で合成する（音声ファイルなし）。続けて操作すると音階が上がっていく。
 * - 触感：振動に対応する端末（Android など）は navigator.vibrate。
 *   iPhone（iOS 18 以降の Safari）は振動に対応しないため、画面外のスイッチ（<input type="checkbox" switch>）を
 *   切り替えたときに OS が出す短い触感を使う（1回ぶんの「コッ」だけ。パターンは間隔をあけて繰り返す）。
 * - BGM：対戦中に流す曲（music.ts）。効果音と同じ AudioContext を使い、効果音とは別にオン／オフできる。
 * 設定（効果音・振動・BGM のオン／オフ）はこの端末に保存する。どれも最初はオン。
 */

export interface FeelSettings {
  readonly sound: boolean;
  readonly haptics: boolean;
  readonly music: boolean;
}

const KEY = 'delipake.feel.v1';
const DEFAULTS: FeelSettings = { sound: true, haptics: true, music: true };

function load(): FeelSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const v = JSON.parse(raw) as Partial<FeelSettings>;
    return { sound: v.sound ?? DEFAULTS.sound, haptics: v.haptics ?? DEFAULTS.haptics, music: v.music ?? DEFAULTS.music };
  } catch {
    return DEFAULTS;
  }
}

let settings: FeelSettings = typeof localStorage === 'undefined' ? DEFAULTS : load();
const listeners = new Set<() => void>();

export const getFeelSettings = (): FeelSettings => settings;
export function subscribeFeel(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function setFeelSettings(next: Partial<FeelSettings>): void {
  settings = { ...settings, ...next };
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 保存できない環境では、この画面の間だけ有効
  }
  listeners.forEach((fn) => fn());
}

// ---------- 効果音 ----------

type AudioCtor = typeof AudioContext;
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicBus: GainNode | null = null;
/** BGM の大きさ（効果音の master が 0.55。効果音が埋もれないよう、それより小さく） */
const MUSIC_GAIN = 0.26;

function ensureAudio(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const Ctor: AudioCtor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
    const comp = ctx.createDynamicsCompressor();
    comp.connect(ctx.destination);
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(comp);
    musicBus = ctx.createGain();
    musicBus.gain.value = MUSIC_GAIN;
    musicBus.connect(comp);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

function audio(): AudioContext | null {
  return settings.sound ? ensureAudio() : null;
}

/** BGM を鳴らす先（BGM がオフのとき・Web Audio が使えないときは null） */
export function musicOutput(): { ctx: AudioContext; bus: GainNode } | null {
  if (!settings.music) return null;
  const ac = ensureAudio();
  return ac && musicBus ? { ctx: ac, bus: musicBus } : null;
}

// iOS などは、ユーザーの操作の中で一度鳴らす（resume する）まで音が出ない
if (typeof document !== 'undefined') {
  const unlock = () => {
    if (settings.sound || settings.music) ensureAudio();
  };
  document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  document.addEventListener('keydown', unlock, { capture: true, passive: true });
}

interface ToneOpts {
  readonly at?: number;
  readonly dur?: number;
  readonly type?: OscillatorType;
  readonly gain?: number;
  /** 終わりの周波数（音程をすべらせる） */
  readonly to?: number;
}

function tone(freq: number, o: ToneOpts = {}): void {
  const ac = audio();
  if (!ac || !master) return;
  const t = ac.currentTime + (o.at ?? 0);
  const dur = o.dur ?? 0.08;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(freq, t);
  if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(o.gain ?? 0.2, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

/** ペンタトニック（ドレミソラ）の n 番目の音。base から上がっていき、2オクターブで頭打ち */
const PENTA = [0, 2, 4, 7, 9];
function penta(base: number, n: number): number {
  const i = Math.max(0, Math.min(n, 10));
  const semis = PENTA[i % 5]! + 12 * Math.floor(i / 5);
  return base * 2 ** (semis / 12);
}

/**
 * 長音階（ドレミファソラシ）の n 番目の音（0 = base のド）。
 * 1歩ごとに1音ずつ上がり、2オクターブ上のド（n = 14）で頭打ちにする。
 */
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
export const SCALE_TOP = 14;
export function scaleNote(base: number, n: number): number {
  const i = Math.max(0, Math.min(Math.floor(n), SCALE_TOP));
  const semis = MAJOR[i % 7]! + 12 * Math.floor(i / 7);
  return base * 2 ** (semis / 12);
}

const C5 = 523.25;

// ---------- 触感 ----------

const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
const isIOS =
  typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
let iosSwitch: HTMLLabelElement | null = null;

function iosTick(): void {
  if (typeof document === 'undefined') return;
  if (!iosSwitch) {
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-100px;top:0;width:1px;height:1px;opacity:0;overflow:hidden;pointer-events:none;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
    iosSwitch = label;
  }
  iosSwitch.click();
}

/** 振動のパターン（ミリ秒：振動, 休み, 振動, …） */
function haptic(pattern: readonly number[]): void {
  if (!settings.haptics) return;
  if (canVibrate) {
    navigator.vibrate([...pattern]);
    return;
  }
  if (!isIOS) return;
  // iPhone は1回ぶんの触感しか出せないので、振動の区切りごとに1回ずつ鳴らす
  let at = 0;
  pattern.forEach((ms, i) => {
    if (i % 2 === 0) {
      if (at === 0) iosTick();
      else window.setTimeout(iosTick, at);
    }
    at += ms;
  });
}

// ---------- 場面ごとの手ざわり ----------

/** なぞっている線が隣の点に吸い付いた */
export function feelSnap(): void {
  tone(1800, { dur: 0.025, type: 'sine', gain: 0.06 });
  haptic([6]);
}

/** 線を1本つないだ（n はこの構築でつないだ本数。続けるほど音が上がる） */
export function feelConnect(n: number): void {
  const f = penta(C5, n - 1);
  tone(f, { dur: 0.09, type: 'triangle', gain: 0.22 });
  tone(f * 2, { dur: 0.05, type: 'sine', gain: 0.06 });
  haptic([12]);
}

/** 取りやめ・道を戻した */
export function feelBack(): void {
  tone(392, { dur: 0.06, type: 'triangle', gain: 0.12, to: 330 });
  haptic([5]);
}

/** トラップを仕掛けた・移した・回収した */
export function feelTrapSet(): void {
  tone(330, { dur: 0.07, type: 'square', gain: 0.07 });
  tone(247, { at: 0.06, dur: 0.09, type: 'square', gain: 0.07 });
  haptic([14]);
}

/**
 * 道を1歩のばした（n は歩数）。ドレミファソラシド…と1歩ごとに音階が上がる（コンボ）。
 * オクターブ上のドに届くたびに和音を重ね、頭打ちの後はきらめきを足して続ける。
 */
export function feelStep(n: number): void {
  const i = n - 1;
  const f = scaleNote(C5, i);
  tone(f, { dur: 0.08, type: 'triangle', gain: 0.16 });
  tone(f * 2, { dur: 0.05, type: 'sine', gain: 0.05 });
  if (i > 0 && i <= SCALE_TOP && i % 7 === 0) {
    // ド（1オクターブ・2オクターブ上）に届いた：ミとソを重ねて「決まった」感じを出す
    tone(f * 2 ** (4 / 12), { at: 0.02, dur: 0.12, type: 'sine', gain: 0.08 });
    tone(f * 2 ** (7 / 12), { at: 0.04, dur: 0.14, type: 'sine', gain: 0.08 });
  } else if (i > SCALE_TOP) {
    tone(f * 2 ** (i % 2 ? 7 / 12 : 4 / 12), { at: 0.03, dur: 0.06, type: 'sine', gain: 0.06 });
  }
  haptic([7]);
}

/** 描いている道が自分の地点に届いた */
export function feelReachCheckpoint(): void {
  tone(1318.5, { dur: 0.16, type: 'triangle', gain: 0.16 });
  tone(1568, { dur: 0.16, type: 'triangle', gain: 0.12 });
  tone(2093, { at: 0.07, dur: 0.2, type: 'sine', gain: 0.12 });
  haptic([15, 50, 15]);
}

/** 描いている道がゴールに届いた */
export function feelReachGoal(): void {
  [1046.5, 1318.5, 1568, 2093].forEach((f, i) => tone(f, { at: i * 0.065, dur: 0.18, type: 'triangle', gain: 0.16 }));
  haptic([20, 40, 20, 40, 30]);
}

/** 実行中：自分のコマが1歩進んだ（n はこの実行で進んだ歩数。進むほど音階が上がる） */
export function feelMove(n: number): void {
  tone(scaleNote(C5, n - 1), { dur: 0.06, type: 'sine', gain: 0.09 });
}

/** 実行中：自分の地点を通過した */
export function feelPassCheckpoint(): void {
  tone(1568, { dur: 0.12, type: 'sine', gain: 0.16, to: 2093 });
  tone(2637, { at: 0.06, dur: 0.18, type: 'sine', gain: 0.1 });
  haptic([30]);
}

/** ゴールした */
export function feelFinish(): void {
  const notes: [number, number, number][] = [
    [784, 0, 0.12],
    [1046.5, 0.12, 0.12],
    [1318.5, 0.24, 0.12],
    [1568, 0.36, 0.45],
  ];
  for (const [f, at, dur] of notes) {
    tone(f, { at, dur, type: 'square', gain: 0.07 });
    tone(f, { at, dur, type: 'triangle', gain: 0.14 });
  }
  haptic([40, 60, 40, 60, 120]);
}

/** 自分がトラップにかかった */
export function feelTrapped(): void {
  tone(180, { dur: 0.3, type: 'sine', gain: 0.3, to: 55 });
  tone(90, { dur: 0.25, type: 'square', gain: 0.06, to: 45 });
  haptic([60, 40, 90]);
}

/** 自分のトラップにほかの人がかかった */
export function feelTrapCaught(): void {
  tone(660, { dur: 0.08, type: 'square', gain: 0.08 });
  tone(990, { at: 0.08, dur: 0.16, type: 'square', gain: 0.08 });
  haptic([20, 40, 40]);
}

/** 盾でウイルスをはじいた */
export function feelShield(): void {
  tone(880, { dur: 0.06, type: 'triangle', gain: 0.09 });
  tone(1320, { at: 0.05, dur: 0.18, type: 'triangle', gain: 0.08, to: 1760 });
  haptic([15, 30, 15]);
}

/** 自分のコマが VPN の線を特急で駆け抜けた（風を切る音が上がっていき、最後に澄んだ音） */
export function feelExpress(): void {
  tone(260, { dur: 0.32, type: 'sawtooth', gain: 0.045, to: 1400 });
  tone(520, { at: 0.04, dur: 0.28, type: 'triangle', gain: 0.05, to: 2100 });
  tone(1568, { at: 0.26, dur: 0.16, type: 'sine', gain: 0.07 });
  haptic([10, 20, 30]);
}

/** ウイルスが目覚めた */
export function feelVirusWake(): void {
  tone(220, { dur: 0.12, type: 'sawtooth', gain: 0.06, to: 330 });
  tone(233, { at: 0.1, dur: 0.14, type: 'sawtooth', gain: 0.06, to: 175 });
  haptic([25, 50, 25]);
}

/** 自分の荷物がウイルスにぶつかった（データ破損） */
export function feelVirusHit(): void {
  [0, 0.05, 0.1, 0.15].forEach((at, i) => tone(i % 2 ? 140 : 620, { at, dur: 0.05, type: 'square', gain: 0.09 }));
  tone(300, { at: 0.2, dur: 0.35, type: 'sawtooth', gain: 0.08, to: 60 });
  haptic([30, 30, 30, 30, 120]);
}

/** ほかの人の荷物がウイルスにぶつかった */
export function feelVirusOther(): void {
  tone(520, { dur: 0.06, type: 'square', gain: 0.05 });
  tone(180, { at: 0.06, dur: 0.12, type: 'square', gain: 0.05 });
}

/** 残り時間がわずか */
export function feelWarn(): void {
  tone(880, { dur: 0.1, type: 'square', gain: 0.05 });
  tone(880, { at: 0.18, dur: 0.1, type: 'square', gain: 0.05 });
  haptic([120]);
}

/** ボタンを押した（吹き出しなど） */
export function feelTap(): void {
  tone(1200, { dur: 0.03, type: 'sine', gain: 0.07 });
  haptic([10]);
}
