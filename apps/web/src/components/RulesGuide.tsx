import {
  createGame,
  DEFAULT_CONFIG,
  DELTA,
  edgeKey,
  type Dir,
  type EdgePair,
  type GameState,
  type PlayerId,
  type PlayerSetup,
  type Point,
} from '@delipake/core';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { boardSize, toPx, type Slot } from '../geometry';
import type { PacketView } from '../game/view';
import { playerStyle } from '../theme';
import { Board, type Drag } from './Board';

/**
 * タイトル画面の遊び方。実際の盤面（Board）を小さく表示し、指の動きと結果を自動でループ再生する。
 * GIF ではなく本物の部品で描くので、UI を変えても説明が自動で追従する。
 */

const W = 4;
const H = 3;
const P = (x: number, y: number): Point => ({ x, y });
const pair = (a: Point, b: Point): EdgePair => [a, b];
const slot = (a: Point, b: Point): Slot => ({ a, b });
const packet = (player: PlayerId, at: Point, heading: Dir, status: PacketView['status'] = 'moving'): PacketView => ({
  player,
  position: at,
  heading,
  status,
});

/** 図解の1場面 */
interface Scene {
  /** この場面を見せる時間 */
  readonly ms: number;
  readonly game: GameState;
  readonly packets: readonly PacketView[];
  readonly previews?: ReadonlyMap<PlayerId, Point[]>;
  /** 指の位置（マス単位の座標）。down は押している */
  readonly finger?: { readonly x: number; readonly y: number; readonly down: boolean } | null;
  readonly drag?: Drag | null;
  readonly selected?: Slot | null;
  /** スティックの向き（方向を選ぶ図解のみ） */
  readonly stick?: Dir | null;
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

/** 図解用の小さな盤面。edges の owner を指定すると、その人の線として描く */
function board(
  players: readonly PlayerSetup[],
  edges: readonly (readonly [Point, Point, PlayerId?])[],
): GameState {
  const game = createGame({
    config: { width: W, height: H },
    players,
    initialEdges: edges.map(([a, b]) => [a, b] as const),
  });
  const owners = new Map(edges.filter((e) => e[2]).map(([a, b, o]) => [edgeKey(a, b), o!]));
  return { ...game, edges: game.edges.map((e) => ({ ...e, owner: owners.get(edgeKey(e.a, e.b)) ?? null })) };
}

const withDraft = (game: GameState, adds: readonly EdgePair[], remove: EdgePair | null): GameState => ({
  ...game,
  turnEdits: { adds, removes: remove ? [remove] : [] },
});

const ME: PlayerSetup = { id: 'P1', source: P(0, 1), heading: 'E', destination: P(3, 1) };
const RIVAL: PlayerSetup = { id: 'P2', source: P(0, 2), heading: 'E', destination: P(3, 0) };

const DEMOS: readonly Demo[] = [
  {
    title: '目的',
    text: `自分のパケット（テープの色）を、同じ記号の宛先サーバーへ届けよう。早く届けた人が勝ち（最大${DEFAULT_CONFIG.maxRounds}ラウンド）。`,
    scenes: () => {
      const g = board([ME], [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1)], [P(2, 1), P(3, 1)]]);
      const path = new Map([['P1', [P(0, 1), P(1, 1), P(2, 1), P(3, 1)]]]);
      return [
        { ms: 1400, game: g, packets: [packet('P1', P(0, 1), 'E')], previews: path, reset: true, note: '● の宛先をめざす' },
        { ms: 700, game: g, packets: [packet('P1', P(1, 1), 'E')] },
        { ms: 700, game: g, packets: [packet('P1', P(2, 1), 'E')] },
        { ms: 1800, game: g, packets: [packet('P1', P(3, 1), 'E', 'delivered')], note: '配送完了！' },
      ];
    },
  },
  {
    title: '線をつなぐ',
    text: '自分の手番に、点から隣の点へなぞると線を1本つなげます（点と点の間をタップして「＋ つなぐ」でも可）。「手番終了」か時間切れで確定。',
    scenes: () => {
      const g = board([ME], [[P(0, 1), P(1, 1)]]);
      const pk = [packet('P1', P(0, 1), 'E')];
      const from = P(1, 1);
      return [
        { ms: 700, game: g, packets: pk, finger: { x: 1.35, y: 1.7, down: false }, reset: true },
        { ms: 450, game: g, packets: pk, finger: { x: 1, y: 1, down: true } },
        {
          ms: 400, game: g, packets: pk, finger: { x: 1.45, y: 1, down: true },
          drag: { from, at: { x: toPx(1.45), y: toPx(1) }, to: null },
        },
        {
          ms: 600, game: g, packets: pk, finger: { x: 2, y: 1, down: true },
          drag: { from, at: { x: toPx(2), y: toPx(1) }, to: P(2, 1) },
        },
        {
          ms: 1800, game: withDraft(g, [pair(P(1, 1), P(2, 1))], null), packets: pk,
          finger: { x: 2.3, y: 1.6, down: false }, note: '＋ 1手番に1本',
        },
      ];
    },
  },
  {
    title: '線を切る',
    text: '線をタップして「✂ 切る」を押すと、線を1本切れます。他の人の線も切れるので、邪魔に使おう。',
    scenes: () => {
      const g = board([ME], [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1)], [P(2, 1), P(3, 1), 'P2']]);
      const pk = [packet('P1', P(0, 1), 'E')];
      const target = slot(P(2, 1), P(3, 1));
      return [
        { ms: 700, game: g, packets: pk, finger: { x: 2.5, y: 1.7, down: false }, reset: true },
        { ms: 300, game: g, packets: pk, finger: { x: 2.5, y: 1.05, down: true } },
        { ms: 800, game: g, packets: pk, finger: { x: 2.5, y: 1.05, down: false }, selected: target, note: 'タップで選ぶ' },
        { ms: 550, game: g, packets: pk, finger: { x: 2.5, y: 0.55, down: false }, selected: target },
        { ms: 300, game: g, packets: pk, finger: { x: 2.5, y: 0.55, down: true }, selected: target },
        {
          ms: 1800, game: withDraft(g, [], pair(target.a, target.b)), packets: pk,
          finger: { x: 2.8, y: 0.3, down: false }, note: '× 1手番に1本',
        },
      ];
    },
  },
  {
    title: '重ね塗り',
    text: '線の上をなぞると重ね塗り（「つなぐ」を1回使う）。重ね塗りした線は、切られても1回分残ります。絶対に通りたい線を守ろう。',
    scenes: () => {
      const target = pair(P(1, 1), P(2, 1));
      const g = board([ME], [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1)], [P(2, 1), P(3, 1)]]);
      const pk = [packet('P1', P(0, 1), 'E')];
      const layered = (layers: number): GameState => ({
        ...g,
        edges: g.edges.map((e) =>
          edgeKey(e.a, e.b) === edgeKey(target[0], target[1])
            ? { ...e, owner: 'P1', ...(layers > 1 ? { layers } : {}) }
            : e,
        ),
      });
      return [
        { ms: 700, game: g, packets: pk, finger: { x: 1.35, y: 1.7, down: false }, reset: true },
        { ms: 400, game: g, packets: pk, finger: { x: 1, y: 1, down: true } },
        {
          ms: 600, game: g, packets: pk, finger: { x: 2, y: 1, down: true },
          drag: { from: P(1, 1), at: { x: toPx(2), y: toPx(1) }, to: P(2, 1) },
        },
        { ms: 1300, game: withDraft(g, [target], null), packets: pk, finger: { x: 2.3, y: 1.6, down: false }, note: '線の上をなぞると「重」' },
        { ms: 1500, game: layered(2), packets: pk, note: '手番終了で ×2 に' },
        { ms: 1300, game: withDraft(layered(2), [], target), packets: pk, note: '他の人に切られても…' },
        { ms: 1900, game: layered(1), packets: pk, note: '1回分残る！' },
      ];
    },
  },
  {
    title: 'パスでためる',
    text: `つなぐも切るもしないでパスすると、次の手番につなげる線と切れる線がそれぞれ＋1（最大＋${DEFAULT_CONFIG.maxSavedAdds}）。使うと、ためた分は元に戻ります。`,
    scenes: () => {
      const g = board([ME], [[P(0, 1), P(1, 1)]]);
      const pk = [packet('P1', P(0, 1), 'E')];
      const first = pair(P(1, 1), P(2, 1));
      const second = pair(P(2, 1), P(3, 1));
      return [
        { ms: 1500, game: g, packets: pk, reset: true, note: '何もせず「パス」すると…' },
        { ms: 1400, game: g, packets: pk, note: '次の手番は 2本 つなげて、2本 切れる！' },
        { ms: 350, game: g, packets: pk, finger: { x: 1, y: 1, down: true } },
        {
          ms: 450, game: g, packets: pk, finger: { x: 2, y: 1, down: true },
          drag: { from: P(1, 1), at: { x: toPx(2), y: toPx(1) }, to: P(2, 1) },
        },
        { ms: 350, game: withDraft(g, [first], null), packets: pk, finger: { x: 2, y: 1, down: false } },
        { ms: 300, game: withDraft(g, [first], null), packets: pk, finger: { x: 2, y: 1, down: true } },
        {
          ms: 450, game: withDraft(g, [first], null), packets: pk, finger: { x: 3, y: 1, down: true },
          drag: { from: P(2, 1), at: { x: toPx(3), y: toPx(1) }, to: P(3, 1) },
        },
        {
          ms: 2000, game: withDraft(g, [first, second], null), packets: pk,
          finger: { x: 3.2, y: 1.7, down: false }, note: '2本つないだ → ためた分は 0 に',
        },
      ];
    },
  },
  {
    title: '進む方向を選ぶ',
    text: '盤面の下のスティックで、パケットが進む方向を選びます。選んだ方向はキャラの横の光る矢印で分かります（線がなければ点線）。自分の手番でなくても選び直せます。他の人には見えません。',
    scenes: () => {
      const g = board([ME], [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1)], [P(1, 0), P(1, 1)]]);
      const at = P(1, 1);
      const go = (d: Dir, to: Point, note: string): Scene => ({
        ms: 1500, game: g, packets: [packet('P1', at, d)], stick: d,
        previews: new Map([['P1', [at, to]]]), note,
      });
      return [
        { ...go('E', P(2, 1), '右へ進む'), reset: true },
        go('N', P(1, 0), '上へ進む'),
        go('S', at, '下は線がない → 進めない'),
      ];
    },
  },
  {
    title: '全員が1マス進む',
    text: '全員の手番が終わると、全パケットが一斉に1マス進みます。選んだ方向に線がなければ、その場に留まります。',
    scenes: () => {
      const g = board([ME, RIVAL], [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1)]]);
      return [
        {
          ms: 1500, game: g, reset: true, note: '全員の手番が終わると…',
          packets: [packet('P1', P(0, 1), 'E'), packet('P2', P(3, 2), 'N')],
        },
        {
          ms: 2000, game: g, note: '線のある ● は進み、線のない ▲ は留まる',
          packets: [packet('P1', P(1, 1), 'E'), packet('P2', P(3, 2), 'N')],
        },
      ];
    },
  },
  {
    title: '配送完了と誤配送',
    text: '自分の宛先に着けば配送完了。他の人の宛先に着くと誤配送で止まり、次のラウンドにそこから再出発します。',
    scenes: () => {
      const g = board([ME, RIVAL], [[P(2, 1), P(3, 1)], [P(2, 0), P(3, 0)]]);
      return [
        { ms: 900, game: g, reset: true, packets: [packet('P1', P(2, 1), 'E')] },
        { ms: 1600, game: g, packets: [packet('P1', P(3, 1), 'E', 'delivered')], note: '● の宛先 → 配送完了 ✓' },
        { ms: 900, game: g, reset: true, packets: [packet('P1', P(2, 0), 'E')] },
        { ms: 1800, game: g, packets: [packet('P1', P(3, 0), 'E', 'misdelivered')], note: '▲ の宛先 → 誤配送で停止 ?' },
      ];
    },
  },
];

const NO_PREVIEWS: ReadonlyMap<PlayerId, Point[]> = new Map();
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
        <Board
          key={epoch}
          className="demo-board"
          game={scene.game}
          packets={scene.packets}
          previews={scene.previews ?? NO_PREVIEWS}
          activePlayer="P1"
          interactive={false}
          onDraw={noop}
          onCut={noop}
          demo={{ drag: scene.drag ?? null, selected: scene.selected ?? null }}
          aim={scene.stick ? { player: 'P1', dir: scene.stick } : null}
        />
        {finger && (
          <span
            className={`demo-finger ${finger.down ? 'down' : ''}`}
            style={{ left: `${(toPx(finger.x) / width) * 100}%`, top: `${(toPx(finger.y) / height) * 100}%` }}
          />
        )}
        {scene.stick && <MiniStick dir={scene.stick} />}
      </div>
      <div className="demo-note" aria-live="polite">{scene.note ?? ' '}</div>
    </div>
  );
}

/** 方向を選ぶ図解用の小さなスティック（見た目だけ） */
function MiniStick({ dir }: { dir: Dir }) {
  const color = playerStyle('P1').color;
  const d = DELTA[dir];
  return (
    <svg className="demo-stick" viewBox="-30 -30 60 60">
      <circle r={27} fill="#0b0f1acc" stroke={color} strokeWidth={2} />
      <circle cx={d.x * 11} cy={d.y * 11} r={11} fill={color} className="demo-stick-knob" />
    </svg>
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
