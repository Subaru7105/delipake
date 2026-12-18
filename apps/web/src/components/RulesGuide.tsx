import {
  createRace,
  edgeKey,
  RACE_DEFAULTS,
  type EdgePair,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceState,
} from '@delipake/core';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { boardSize, toPx, type Slot } from '../geometry';
import { RaceBoard, type RaceBoardMode, type RacePacketView } from '../race/RaceBoard';
import { BUILD_MS, ROUTE_MS } from '../race/useRaceGame';
import type { Drag } from './board/hitTest';

/**
 * 遊び方のカード。実際の盤面（RaceBoard）を小さく表示し、指の動きと結果を自動でループ再生する。
 * GIF ではなく本物の部品で描くので、UI を変えても説明が自動で追従する。
 */

const W = 5;
const H = 3;
const P = (x: number, y: number): Point => ({ x, y });
const slot = (a: Point, b: Point): Slot => ({ a, b });
const at = (player: PlayerId, p: Point, finished = false): RacePacketView => ({ player, position: p, finished });

/** 図解の1場面 */
interface Scene {
  readonly ms: number;
  readonly race: RaceState;
  readonly packets: readonly RacePacketView[];
  readonly mode?: RaceBoardMode;
  readonly build?: RaceBuild | null;
  readonly route?: readonly Point[] | null;
  readonly routes?: ReadonlyMap<PlayerId, readonly Point[]> | null;
  /** 指の位置（マス単位の座標）。down は押している */
  readonly finger?: { readonly x: number; readonly y: number; readonly down: boolean } | null;
  readonly drag?: Drag | null;
  readonly selected?: Slot | null;
  /** 選んだ点（トラップの吹き出し） */
  readonly selectedNode?: Point | null;
  /** 盤面の下に出す短い説明 */
  readonly note?: string;
  /** ここから盤面を作り直す（パケットが逆戻りするアニメーションを出さない） */
  readonly reset?: boolean;
}

interface Demo {
  readonly title: string;
  readonly text: string;
  readonly scenes: () => Scene[];
}

/**
 * 図解用の小さなコース。P1（●）は (0,1) から地点 (2,0) → ゴール (4,1)、P2（▲）は (0,2) から (2,2) → (4,0)。
 * 線の後ろに重なり（塗った人。初期線は null）を並べると、その重なりで描く。
 */
function course(edges: readonly (readonly [Point, Point, ...(PlayerId | null)[]])[], players: 1 | 2 = 2): RaceState {
  const race = createRace({
    config: { width: W, height: H },
    players: [
      { id: 'P1', start: P(0, 1), checkpoints: [P(2, 0), P(4, 1)] },
      { id: 'P2', start: P(0, 2), checkpoints: [P(2, 2), P(4, 0)] },
    ].slice(0, players),
    initialEdges: edges.map(([a, b]) => [a, b] as const),
  });
  const layers = new Map(edges.map(([a, b, ...l]) => [edgeKey(a, b), l.length ? l : [null]]));
  return { ...race, edges: race.edges.map((e) => ({ ...e, layers: layers.get(edgeKey(e.a, e.b)) ?? e.layers })) };
}

/** 場面のパケットの位置（next は通った地点の数） */
function moved(race: RaceState, where: readonly [PlayerId, Point, number][]): RaceState {
  return { ...race, packets: where.map(([player, position, next]) => ({ player, position, next })) };
}

const build = (adds: EdgePair[], removes: EdgePair[] = []): RaceBuild => ({ adds, removes });
const dragAt = (x: number, y: number) => ({ x: toPx(x), y: toPx(y) });

const DEMOS: readonly Demo[] = [
  {
    title: '目的',
    text: `自分の色の地点を 1 → 2 → … → ゴール の順に通ろう。地点とゴールは人ごとに違います。早くゴールした人が勝ち（最大${RACE_DEFAULTS.maxTurns}ターン）。`,
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)], [P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)]], 1);
      const path = [P(0, 1), P(1, 1), P(1, 0), P(2, 0), P(3, 0), P(3, 1), P(4, 1)];
      const step = (i: number, ms: number, note?: string): Scene => ({
        ms,
        race: moved(r, [['P1', path[i]!, i >= 6 ? 2 : i >= 3 ? 1 : 0]]),
        packets: [at('P1', path[i]!, i === 6)],
        route: path.slice(i),
        ...(note ? { note } : {}),
      });
      return [
        { ...step(0, 1400, '● の地点 1 → ゴールへ'), reset: true },
        step(1, 450), step(2, 450), step(3, 900, '地点 1 を通過 ✓'), step(4, 450), step(5, 450),
        step(6, 1800, 'ゴール！'),
      ];
    },
  },
  {
    title: 'ターンの流れ',
    text: `全員が同時に「構築（${BUILD_MS / 1000}秒）→ ルート（${ROUTE_MS / 1000}秒）→ 実行」を繰り返します。ほかの人の構築は、締め切るまで見えません。`,
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(0, 2), P(1, 2)]]);
      const b = build([[P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)]]);
      const built = course([
        [P(0, 1), P(1, 1)], [P(0, 2), P(1, 2)],
        [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P1'], [P(1, 2), P(2, 2), 'P2'],
      ]);
      const mine = [P(0, 1), P(1, 1), P(1, 0), P(2, 0)];
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine], ['P2', theirs]]);
      const packets = (i: number) => [at('P1', mine[Math.min(i, 3)]!), at('P2', theirs[Math.min(i, 2)]!)];
      return [
        { ms: 1700, race: r, packets: packets(0), mode: 'build', build: b, reset: true, note: '① 構築：線をつなぐ・回収する' },
        { ms: 2000, race: built, packets: packets(0), mode: 'route', route: mine, note: '② ルート：みんなの線が見える。道を描く' },
        { ms: 500, race: built, packets: packets(1), route: mine.slice(1), routes, note: '③ 実行：全員が同時に進む' },
        { ms: 500, race: built, packets: packets(2), route: mine.slice(2), routes, note: '③ 実行：全員が同時に進む' },
        { ms: 1600, race: built, packets: packets(3), route: mine.slice(3), routes, note: '③ 実行：全員が同時に進む' },
      ];
    },
  },
  {
    title: '線をつなぐ',
    text: `構築では、点から隣の点へなぞると線をつなげます（点と点の間をタップして「＋ つなぐ」でも可）。線は1人${RACE_DEFAULTS.stock}本のストックから使い、回復しません。`,
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)]], 1);
      const pk = [at('P1', P(0, 1))];
      const from = P(1, 1);
      return [
        { ms: 700, race: r, packets: pk, mode: 'build', finger: { x: 1.35, y: 1.7, down: false }, reset: true },
        { ms: 450, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 1, down: true } },
        {
          ms: 400, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 0.55, down: true },
          drag: { from, at: dragAt(1, 0.55), to: null },
        },
        {
          ms: 600, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 0, down: true },
          drag: { from, at: dragAt(1, 0), to: P(1, 0) },
        },
        {
          ms: 1800, race: r, packets: pk, mode: 'build', build: build([[P(1, 0), P(1, 1)]]),
          finger: { x: 1.5, y: 0.6, down: false }, note: 'ストックを1本使う',
        },
      ];
    },
  },
  {
    title: '回収して使い回す',
    text: '構築中は自分の線が光ります。自分の線をタップして「♻ 回収 +1」を押すと、ストックが1本戻ります。「♻ 全部回収」でまとめて戻すこともできます。通り過ぎた後ろの線を、前に使い回そう。',
    scenes: () => {
      const r = moved(course([[P(0, 1), P(1, 1), 'P1'], [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P1']], 1), [
        ['P1', P(2, 0), 1],
      ]);
      const pk = [at('P1', P(2, 0))];
      const back = slot(P(0, 1), P(1, 1));
      return [
        { ms: 900, race: r, packets: pk, mode: 'build', reset: true, note: '後ろに自分の線が残っている' },
        { ms: 500, race: r, packets: pk, mode: 'build', finger: { x: 0.5, y: 1, down: true }, selected: back },
        { ms: 1100, race: r, packets: pk, mode: 'build', finger: { x: 0.5, y: 1.1, down: false }, selected: back },
        { ms: 1300, race: r, packets: pk, mode: 'build', build: build([], [[back.a, back.b]]), note: '♻ 回収：ストック +1' },
        {
          ms: 1800, race: r, packets: pk, mode: 'build', build: build([[P(2, 0), P(3, 0)]], [[back.a, back.b]]),
          note: '回収した1本を前に使う',
        },
      ];
    },
  },
  {
    title: 'トラップ',
    text: '構築中に点をタップすると、トラップを1つ仕掛けられます（線のストックは使いません）。自分にしか見えず、ほかの人が踏むとそのターンはそこで止まります。踏まれると全員に見えるようになり、その場に残ります。もう一度タップで回収、別の点で移せます。',
    scenes: () => {
      const r = course([[P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'], [P(0, 1), P(1, 1)]]);
      const trapAt = P(1, 2);
      const set = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: false }] };
      const sprung = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: true }] };
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P2', theirs]]);
      const pk = (p2: Point, trapped = false): RacePacketView[] => [
        at('P1', P(0, 1)),
        { ...at('P2', p2), ...(trapped ? { trapped } : {}) },
      ];
      return [
        { ms: 900, race: r, packets: pk(P(0, 2)), mode: 'build', reset: true, note: '▲ が通りそうな点を狙う' },
        { ms: 500, race: r, packets: pk(P(0, 2)), mode: 'build', finger: { x: 1, y: 2, down: true }, selectedNode: trapAt },
        { ms: 1200, race: r, packets: pk(P(0, 2)), mode: 'build', finger: { x: 1.3, y: 1.6, down: false }, selectedNode: trapAt },
        {
          ms: 1300, race: r, packets: pk(P(0, 2)), mode: 'build', build: { adds: [], removes: [], trap: trapAt },
          note: '仕掛けた（自分にしか見えない）',
        },
        { ms: 700, race: set, packets: pk(P(0, 2)), routes, note: '実行：▲ が進む' },
        { ms: 2200, race: sprung, packets: pk(P(1, 2), true), routes, note: '踏んだら、このターンはそこで止まる' },
      ];
    },
  },
  {
    title: '重ね塗り',
    text: 'ほかの人の線は、持ち主が回収すると消えてしまいます。その線に「重ね塗り」しておくと、回収されても線が残ります（ストックを1本使います）。通りたい線の守りに。',
    scenes: () => {
      const line = slot(P(1, 1), P(2, 1));
      const r = course([[P(0, 1), P(1, 1)], [line.a, line.b, 'P2']]);
      const pk = [at('P1', P(0, 1)), at('P2', P(0, 2))];
      const layered = course([[P(0, 1), P(1, 1)], [line.a, line.b, 'P2', 'P1']]);
      const saved = course([[P(0, 1), P(1, 1)], [line.a, line.b, 'P1']]);
      return [
        { ms: 800, race: r, packets: pk, mode: 'build', finger: { x: 1.5, y: 1.1, down: true }, selected: line, reset: true },
        { ms: 1200, race: r, packets: pk, mode: 'build', finger: { x: 1.7, y: 0.6, down: false }, selected: line },
        { ms: 1200, race: r, packets: pk, mode: 'build', build: build([[line.a, line.b]]), note: '重ね塗り' },
        { ms: 1400, race: layered, packets: pk, note: '×2：2重になった' },
        { ms: 1900, race: saved, packets: pk, note: '▲ が回収しても、線は残る' },
      ];
    },
  },
  {
    title: 'ルートを描く',
    text: 'ルートでは、自分のパケットから線の上をなぞって、一筆書きで道を描きます。途中で離しても、矢印の先から続けて描けます。道の途中の点を押すと、そこまで戻せます。',
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)], [P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)]], 1);
      const pk = [at('P1', P(0, 1))];
      const full = [P(0, 1), P(1, 1), P(1, 0), P(2, 0), P(3, 0), P(3, 1), P(4, 1)];
      const s = (n: number, ms: number, finger: { x: number; y: number; down: boolean }, note?: string): Scene => ({
        ms, race: r, packets: pk, mode: 'route', route: full.slice(0, n), finger, ...(note ? { note } : {}),
      });
      return [
        { ...s(1, 900, { x: 0.3, y: 1.6, down: false }, 'パケットからなぞる'), reset: true },
        s(1, 350, { x: 0, y: 1, down: true }, 'パケットからなぞる'),
        s(2, 350, { x: 1, y: 1, down: true }, 'パケットからなぞる'),
        s(3, 350, { x: 1, y: 0, down: true }, 'パケットからなぞる'),
        s(4, 700, { x: 2, y: 0, down: true }, 'パケットからなぞる'),
        s(4, 1200, { x: 2.3, y: 0.7, down: false }, '離しても大丈夫'),
        s(4, 600, { x: 2, y: 0, down: true }, '矢印の先から続ける'),
        s(5, 350, { x: 3, y: 0, down: true }, '矢印の先から続ける'),
        s(6, 350, { x: 3, y: 1, down: true }, '矢印の先から続ける'),
        s(7, 1800, { x: 4, y: 1, down: true }, 'ゴールまでつながった！'),
      ];
    },
  },
  {
    title: '実行',
    text: '全員が描いた道を最後まで同時に進みます。パケットどうしはぶつかりません。ほかの人の地点は素通りできます。',
    scenes: () => {
      const r = course([
        [P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)],
        [P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'],
      ]);
      const mine = [P(0, 1), P(1, 1), P(1, 0), P(2, 0)];
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine], ['P2', theirs]]);
      const s = (i: number, ms: number, note: string): Scene => {
        const m = Math.min(i, 3);
        const t = Math.min(i, 2);
        return {
          ms,
          race: moved(r, [['P1', mine[m]!, m >= 3 ? 1 : 0], ['P2', theirs[t]!, t >= 2 ? 1 : 0]]),
          packets: [at('P1', mine[m]!), at('P2', theirs[t]!)],
          route: mine.slice(m),
          routes,
          note,
        };
      };
      return [
        { ...s(0, 1200, '点線はほかの人の道'), reset: true },
        s(1, 500, '点線はほかの人の道'),
        s(2, 600, '点線はほかの人の道'),
        s(3, 1800, 'どちらも自分の地点 1 を通過 ✓'),
      ];
    },
  },
];

const noop = () => {};

/** 場面を順に見せてループする */
function DemoPlayer({ demo }: { demo: Demo }) {
  const scenes = useMemo(() => demo.scenes(), [demo]);
  const [step, setStep] = useState({ index: 0, loop: 0 });
  const scene = scenes[step.index]!;
  useEffect(() => {
    const id = setTimeout(
      () =>
        setStep((s) =>
          s.index + 1 >= scenes.length ? { index: 0, loop: s.loop + 1 } : { index: s.index + 1, loop: s.loop },
        ),
      scene.ms,
    );
    return () => clearTimeout(id);
  }, [step, scene.ms, scenes.length]);

  // reset の場面に来たら盤面を作り直す（パケットが逆戻りして見えないように）
  const resets = scenes.slice(0, step.index + 1).filter((s) => s.reset).length;
  const epoch = step.loop * scenes.length + resets;
  const { width, height } = boardSize({ width: W, height: H });
  const finger = scene.finger;

  return (
    <div className="demo">
      <div className="demo-board-wrap" aria-hidden="true">
        <RaceBoard
          key={epoch}
          className="demo-board"
          race={scene.race}
          packets={scene.packets}
          me="P1"
          mode={scene.mode ?? 'view'}
          build={scene.build ?? null}
          route={scene.route ?? null}
          routes={scene.routes ?? null}
          onDraw={noop}
          onRecycle={noop}
          onRecycleAll={noop}
          onCancelAdds={noop}
          onTrap={noop}
          onRoute={noop}
          demo={{ drag: scene.drag ?? null, selected: scene.selected ?? null, selectedNode: scene.selectedNode ?? null }}
        />
        {finger && (
          <span
            className={`demo-finger ${finger.down ? 'down' : ''}`}
            style={{ left: `${(toPx(finger.x) / width) * 100}%`, top: `${(toPx(finger.y) / height) * 100}%` }}
          />
        )}
      </div>
      <div className="demo-note" aria-live="polite">{scene.note ?? ' '}</div>
    </div>
  );
}

/**
 * 遊び方のカード。← → かスワイプでめくる。
 * onFinish を渡すと（チュートリアル）、最初と最後で折り返さず、最後のカードの → が「はじめる」になる。
 */
export function RulesGuide({ onFinish }: { onFinish?: () => void } = {}) {
  const [index, setIndex] = useState(0);
  const demo = DEMOS[index]!;
  const last = index === DEMOS.length - 1;
  const go = (delta: number) =>
    setIndex((i) => (onFinish ? Math.min(DEMOS.length - 1, Math.max(0, i + delta)) : (i + delta + DEMOS.length) % DEMOS.length));
  const swipe = useRef<number | null>(null);

  const onPointerDown = (e: PointerEvent) => {
    swipe.current = e.clientX;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (swipe.current === null) return;
    const dx = e.clientX - swipe.current;
    swipe.current = null;
    if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
  };

  return (
    <div className="guide" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => (swipe.current = null)}>
      <div className="guide-head">
        <span className="guide-step">
          {index + 1}/{DEMOS.length}
        </span>
        <strong>{demo.title}</strong>
      </div>
      <DemoPlayer key={index} demo={demo} />
      <p className="guide-text">{demo.text}</p>
      <div className="guide-nav">
        <button onClick={() => go(-1)} aria-label="前へ" disabled={!!onFinish && index === 0}>←</button>
        <span className="guide-dots" role="tablist" aria-label="遊び方のページ">
          {DEMOS.map((d, i) => (
            <button
              key={d.title}
              role="tab"
              aria-selected={i === index}
              aria-label={d.title}
              className={i === index ? 'on' : ''}
              onClick={() => setIndex(i)}
            />
          ))}
        </span>
        {onFinish && last ? (
          <button className="primary guide-finish" onClick={onFinish}>はじめる</button>
        ) : (
          <button onClick={() => go(1)} aria-label="次へ">→</button>
        )}
      </div>
    </div>
  );
}
