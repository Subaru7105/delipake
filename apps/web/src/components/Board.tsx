import { edgeKey, inBounds, nodeKey, type Edge, type GameState, type PlayerId, type Point } from '@delipake/core';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CELL, MARGIN, NODE_R, allSlots, boardSize, toPx, type Slot } from '../geometry';
import { INITIAL_EDGE_COLOR, PLAYER_STYLES, playerStyle } from '../theme';
import type { PacketView } from '../game/view';
import { PacketSprite } from './PacketSprite';

interface Props {
  game: GameState;
  packets: readonly PacketView[];
  previews: ReadonlyMap<PlayerId, Point[]>;
  activePlayer: PlayerId | null;
  interactive: boolean;
  /** 点から隣の点へなぞり終えたとき（線をつなぐ） */
  onDraw: (slot: Slot) => void;
  /** 線を選んで吹き出しの「切る」を押したとき（切る予定にする／取りやめる） */
  onCut: (slot: Slot) => void;
  /** 遊び方の図解用：操作しなくても、なぞり中の線・選んだ線と吹き出しを表示する */
  demo?: { readonly drag?: Drag | null; readonly selected?: Slot | null };
  /** 追加のクラス（図解用の小さな盤面など） */
  className?: string;
}

/** なぞり始められる、点の中心からの距離 */
const GRAB_R = 42;
/** タップで線を選べる、線からの距離 */
const SELECT_R = 30;
/** これ以上指が動いたら、タップではなくなぞる操作とみなす */
const MOVE_TOL = 12;

type Xy = { readonly x: number; readonly y: number };

interface Gesture {
  readonly start: Xy;
  /** なぞり始めの点（点の近くで押したとき） */
  readonly node: Point | null;
  /** タップで選ぶ線の候補（線の近くで押したとき） */
  readonly slot: Slot | null;
}
/** これ以上引っぱると隣のノードにつながる（1マスに対する割合） */
const SNAP_RATIO = 0.5;

export interface Drag {
  readonly from: Point;
  /** 指（ポインタ）の位置。SVG 座標 */
  readonly at: { x: number; y: number };
  /** つながる先の隣のノード。まだ届いていなければ null */
  readonly to: Point | null;
}

/** 同じノードにいるパケットをずらして表示する */
const STACK_OFFSETS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-17, 0], [17, 0]],
  3: [[-17, -12], [17, -12], [0, 14]],
  4: [[-17, -14], [17, -14], [-17, 14], [17, 14]],
};

/** 進路予告の線が重ならないよう、プレイヤーごとに少しずらす */
const PREVIEW_SHIFT = [-6, -2, 2, 6];

export function Board(props: Props) {
  const { game, packets, previews, activePlayer, interactive, onDraw, onCut } = props;
  const { width, height } = boardSize(game.config);
  const slots = allSlots(game.config);
  const { adds: draftAdds, remove: draftRemove } = game.phase === 'edit' ? game.turnEdits : NO_DRAFT;
  const removeKey = draftRemove ? edgeKey(draftRemove[0], draftRemove[1]) : null;
  const draftColor = playerStyle(activePlayer).color;

  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** タップで選んだ線。横に「切る」の吹き出しを出す */
  const [selected, setSelected] = useState<Slot | null>(null);

  const reset = () => {
    gesture.current = null;
    setDrag(null);
  };
  // 手番が終わったら操作の途中でも取りやめる
  useEffect(() => {
    if (!interactive) {
      reset();
      setSelected(null);
    }
  }, [interactive]);
  // 下書きが変わったら（切った・つないだ・↶↷）選択を解く
  const draftKey = `${draftAdds.map(([a, b]) => edgeKey(a, b)).join(',')}/${removeKey ?? ''}`;
  // オンラインでは受信のたびに配列が作り直されるので、中身で比べる
  const edgesKey = game.edges.map((e) => edgeKey(e.a, e.b)).join(';');
  useEffect(() => setSelected(null), [draftKey, edgesKey]);
  useEffect(() => () => reset(), []);

  const toSvg = (e: PointerEvent) => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || !e.isPrimary) return;
    const at = toSvg(e);
    if (!at) return;
    const near = { x: Math.round((at.x - MARGIN) / CELL), y: Math.round((at.y - MARGIN) / CELL) };
    const nodeDist = Math.hypot(at.x - toPx(near.x), at.y - toPx(near.y));
    const node = inBounds(game.config, near) && nodeDist <= GRAB_R ? near : null;
    // 点の真上はどの線か決められないので、タップで選ぶ対象にしない
    const selectable = [...game.edges, ...draftAdds.map(([a, b]) => ({ a, b, owner: null }))];
    const slot = nodeDist > NODE_R + 6 ? nearestEdge(selectable, at) : null;

    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    reset();
    gesture.current = { start: at, node, slot };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    const at = toSvg(e);
    if (!at) return;
    if (!drag && Math.hypot(at.x - g.start.x, at.y - g.start.y) < MOVE_TOL) return;
    // 動いたらタップではない。点から始めていればなぞる操作
    setSelected(null);
    if (!g.node) {
      gesture.current = null;
      return;
    }
    setDrag({ from: g.node, at, to: dragTarget(game, g.node, at) });
  };

  const onPointerUp = () => {
    const g = gesture.current;
    const done = drag?.to ? normalizeSlot(drag.from, drag.to) : null;
    const tapped = g && !drag;
    reset();
    if (done) onDraw(done);
    // タップ：線の近くなら選ぶ（同じ線をもう一度タップすると解除）。線のない所なら選択を解く
    else if (tapped) setSelected((cur) => (g.slot && !(cur && sameSlot(cur, g.slot)) ? g.slot : null));
  };

  // 図解では操作の代わりに demo の内容を表示する
  const shownSelected = interactive ? selected : (props.demo?.selected ?? null);
  const shownDrag = drag ?? props.demo?.drag ?? null;
  const bubble = shownSelected ? bubbleFor(game, shownSelected, draftAdds, draftRemove) : null;

  const stacks = new Map<string, PacketView[]>();
  for (const p of packets) {
    const k = nodeKey(p.position);
    stacks.set(k, [...(stacks.get(k) ?? []), p]);
  }

  return (
    <>
    <svg
      ref={svgRef}
      className={`board ${interactive ? 'editable' : ''} ${drag ? 'dragging' : ''} ${props.className ?? ''}`}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label="ネットワーク盤面"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={reset}
      onContextMenu={(e) => e.preventDefault()}
    >
      <defs>
        {/* 水平・垂直の線は bbox の高さ/幅が0になり、objectBoundingBox 基準のフィルタだと消えてしまう */}
        <filter id="glow" filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {/* 面積のある図形用（transform 内でも使える） */}
        <filter id="glow-box" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 線を張れる場所（空き） */}
      <g stroke="#1f2a48" strokeWidth={3} strokeDasharray="4 8">
        {slots.map((s) => (
          <line key={edgeKey(s.a, s.b)} x1={toPx(s.a.x)} y1={toPx(s.a.y)} x2={toPx(s.b.x)} y2={toPx(s.b.y)} />
        ))}
      </g>

      {/* 通信経路 */}
      <g strokeLinecap="round">
        {game.edges.map((e) => {
          const key = edgeKey(e.a, e.b);
          const owned = e.owner !== null;
          const color = owned ? playerStyle(e.owner).color : INITIAL_EDGE_COLOR;
          const removing = key === removeKey;
          return (
            <line
              key={key}
              className={removing ? 'edge-removing' : undefined}
              x1={toPx(e.a.x)} y1={toPx(e.a.y)} x2={toPx(e.b.x)} y2={toPx(e.b.y)}
              stroke={color}
              strokeWidth={owned ? 9 : 7}
              opacity={removing ? 0.25 : 1}
              strokeDasharray={removing ? '10 8' : undefined}
              filter={owned && !removing ? 'url(#glow)' : undefined}
            />
          );
        })}
        {/* この手番でつなぐ線（下書き）。手番終了で確定する */}
        {draftAdds.map(([a, b]) => (
          <line
            key={edgeKey(a, b)}
            className="edge-draft"
            x1={toPx(a.x)} y1={toPx(a.y)} x2={toPx(b.x)} y2={toPx(b.y)}
            stroke={draftColor}
            strokeWidth={9}
            filter="url(#glow)"
          />
        ))}
      </g>

      {/* 線の所有者記号（色に頼らない識別） */}
      <g>
        {game.edges
          .filter((e) => e.owner !== null && edgeKey(e.a, e.b) !== removeKey)
          .map((e) => {
            const cx = (toPx(e.a.x) + toPx(e.b.x)) / 2;
            const cy = (toPx(e.a.y) + toPx(e.b.y)) / 2;
            const st = playerStyle(e.owner);
            return (
              <g key={edgeKey(e.a, e.b)} transform={`translate(${cx} ${cy})`}>
                <circle r={11} fill="#0b0f1a" stroke={st.color} strokeWidth={2} />
                <text className="edge-symbol" fill={st.color}>{st.symbol}</text>
              </g>
            );
          })}
      </g>

      {/* タップで選んだ線 */}
      {shownSelected && (
        <line
          className="edge-selected"
          x1={toPx(shownSelected.a.x)} y1={toPx(shownSelected.a.y)} x2={toPx(shownSelected.b.x)} y2={toPx(shownSelected.b.y)}
          pointerEvents="none"
        />
      )}

      {/* 下書きの印：つなぐ線は ＋、切る線は × */}
      {draftAdds.map((p) => (
        <DraftMark key={edgeKey(p[0], p[1])} pair={p} color={draftColor} text="+" />
      ))}
      {draftRemove && <DraftMark pair={draftRemove} color="#f87171" text="×" />}

      {/* ノード */}
      <g fill="#cbd5e1">
        {Array.from({ length: game.config.height }, (_, y) =>
          Array.from({ length: game.config.width }, (_, x) => (
            <circle key={`${x},${y}`} cx={toPx(x)} cy={toPx(y)} r={NODE_R} />
          )),
        )}
      </g>

      {/* サーバー */}
      <g>
        {game.servers.map((s) => {
          const st = playerStyle(s.player);
          const x = toPx(s.node.x);
          const y = toPx(s.node.y);
          return s.kind === 'destination' ? (
            <g key={`d-${s.player}`} transform={`translate(${x} ${y})`}>
              <rect x={-30} y={-30} width={60} height={60} rx={8} fill="#0f172a" stroke={st.color} strokeWidth={4} filter="url(#glow-box)" />
              <text className="server-symbol" fill={st.color}>{st.symbol}</text>
            </g>
          ) : (
            <circle key={`s-${s.player}`} cx={x} cy={y} r={27} fill="none" stroke={st.color} strokeWidth={3} strokeDasharray="6 5" />
          );
        })}
      </g>

      {/* 進路予告 */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {[...previews.entries()].map(([player, points]) => {
          const idx = PLAYER_STYLES.findIndex((p) => p.id === player);
          const shift = PREVIEW_SHIFT[idx] ?? 0;
          const st = playerStyle(player);
          const last = points.at(-1)!;
          return (
            <g key={player} opacity={activePlayer === player ? 1 : 0.7}>
              <polyline
                points={points.map((p) => `${toPx(p.x) + shift},${toPx(p.y) + shift}`).join(' ')}
                stroke={st.color}
                strokeWidth={4}
                strokeDasharray="10 8"
                className="preview-path"
              />
              <circle cx={toPx(last.x) + shift} cy={toPx(last.y) + shift} r={8} fill={st.color} />
            </g>
          );
        })}
      </g>

      {/* パケット */}
      <g>
        {packets.map((p) => {
          const stack = stacks.get(nodeKey(p.position)) ?? [p];
          const i = stack.indexOf(p);
          const [dx, dy] = STACK_OFFSETS[stack.length]?.[i] ?? [0, 0];
          const st = playerStyle(p.player);
          return (
            <g
              key={p.player}
              className="packet"
              style={{ transform: `translate(${toPx(p.position.x) + dx}px, ${toPx(p.position.y) + dy}px)` }}
            >
              {activePlayer === p.player && <circle className="active-ring" r={30} fill="none" stroke={st.color} strokeWidth={3} />}
              <PacketSprite tapeColor={st.color} pixel={3.5} />
              {p.status === 'delivered' && <Badge text="✓" color="#4ade80" />}
              {p.status === 'misdelivered' && <Badge text="?" color="#f87171" />}
            </g>
          );
        })}
      </g>

      {shownDrag && <DragLine drag={shownDrag} color={draftColor} />}
    </svg>
    {bubble && shownSelected && (
      <button
        type="button"
        className={`edge-bubble ${bubble.side} ${bubble.tone}`}
        style={{ left: `${(bubble.x / width) * 100}%`, top: `${(bubble.y / height) * 100}%` }}
        tabIndex={interactive ? undefined : -1}
        aria-hidden={interactive ? undefined : true}
        onClick={() => {
          if (!interactive) return;
          setSelected(null);
          navigator.vibrate?.(15);
          onCut(shownSelected);
        }}
      >
        {bubble.label}
      </button>
    )}
    </>
  );
}

const NO_DRAFT = { adds: [], remove: null } as const;
const sameSlot = (x: Slot, y: Slot) => edgeKey(x.a, x.b) === edgeKey(y.a, y.b);
const asSlot = (pair: readonly [Point, Point] | null): Slot | null => (pair ? normalizeSlot(pair[0], pair[1]) : null);

interface Bubble {
  readonly label: string;
  /** 吹き出しを線のどちら側に出すか */
  readonly side: 'up' | 'down' | 'left' | 'right';
  readonly tone: 'cut' | 'undo';
  /** 線の中央（SVG 座標） */
  readonly x: number;
  readonly y: number;
}

/**
 * 選んだ線の横に出す吹き出し。指や線を隠さないよう、横線なら上、縦線なら右に出す（盤面の端では反対側）。
 * 文言は線の状態で変える：普通の線は「切る」、切る予定の線は「切るのをやめる」、この手番でつないだ線は「つなぐのをやめる」。
 */
function bubbleFor(
  game: GameState,
  slot: Slot,
  draftAdds: readonly (readonly [Point, Point])[],
  draftRemove: readonly [Point, Point] | null,
): Bubble {
  const removing = asSlot(draftRemove);
  const adding = draftAdds.some((p) => sameSlot(asSlot(p)!, slot));
  const horizontal = slot.a.y === slot.b.y;
  const side = horizontal ? (slot.a.y === 0 ? 'down' : 'up') : slot.a.x === game.config.width - 1 ? 'left' : 'right';
  const x = (toPx(slot.a.x) + toPx(slot.b.x)) / 2;
  const y = (toPx(slot.a.y) + toPx(slot.b.y)) / 2;
  if (removing && sameSlot(removing, slot)) return { label: '切るのをやめる', side, tone: 'undo', x, y };
  if (adding) return { label: 'つなぐのをやめる', side, tone: 'undo', x, y };
  return { label: '✂ 切る', side, tone: 'cut', x, y };
}

/** 引っぱっている方向（縦か横の大きいほう）の隣のノード。半マス以上引いたら届いたとみなす */
function dragTarget(game: GameState, from: Point, at: { x: number; y: number }): Point | null {
  const dx = at.x - toPx(from.x);
  const dy = at.y - toPx(from.y);
  if (Math.max(Math.abs(dx), Math.abs(dy)) < CELL * SNAP_RATIO) return null;
  const to = Math.abs(dx) >= Math.abs(dy)
    ? { x: from.x + Math.sign(dx), y: from.y }
    : { x: from.x, y: from.y + Math.sign(dy) };
  return inBounds(game.config, to) ? to : null;
}

/** allSlots と同じ向き（左上が a）にそろえる */
function normalizeSlot(p: Point, q: Point): Slot {
  return p.x < q.x || p.y < q.y ? { a: p, b: q } : { a: q, b: p };
}

/** ドラッグ中の線。届いたら隣のノードまで実線、届く前は指の方向へ点線で伸ばす */
function DragLine({ drag, color }: { drag: Drag; color: string }) {
  const x1 = toPx(drag.from.x);
  const y1 = toPx(drag.from.y);
  let x2: number;
  let y2: number;
  if (drag.to) {
    x2 = toPx(drag.to.x);
    y2 = toPx(drag.to.y);
  } else {
    const dx = drag.at.x - x1;
    const dy = drag.at.y - y1;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const len = Math.min(Math.abs(horizontal ? dx : dy), CELL);
    x2 = horizontal ? x1 + Math.sign(dx) * len : x1;
    y2 = horizontal ? y1 : y1 + Math.sign(dy) * len;
  }
  return (
    <g className="drag-line" pointerEvents="none">
      <circle cx={x1} cy={y1} r={NODE_R + 8} fill="none" stroke={color} strokeWidth={3} />
      <line
        x1={x1} y1={y1} x2={x2} y2={y2}
        stroke={color}
        strokeWidth={drag.to ? 8 : 5}
        strokeLinecap="round"
        strokeDasharray={drag.to ? undefined : '6 8'}
        opacity={drag.to ? 0.9 : 0.6}
      />
      {drag.to && <circle cx={x2} cy={y2} r={NODE_R + 8} fill={color} opacity={0.35} />}
    </g>
  );
}

/** 押した位置に最も近い線（SELECT_R 以内）。線は縦か横なので点と線分の距離で測る */
function nearestEdge(edges: readonly Edge[], at: Xy): Slot | null {
  let best: Slot | null = null;
  let bestDist = SELECT_R;
  for (const e of edges) {
    const x1 = toPx(Math.min(e.a.x, e.b.x));
    const x2 = toPx(Math.max(e.a.x, e.b.x));
    const y1 = toPx(Math.min(e.a.y, e.b.y));
    const y2 = toPx(Math.max(e.a.y, e.b.y));
    const dx = at.x < x1 ? x1 - at.x : at.x > x2 ? at.x - x2 : 0;
    const dy = at.y < y1 ? y1 - at.y : at.y > y2 ? at.y - y2 : 0;
    const d = Math.hypot(dx, dy);
    if (d < bestDist) {
      bestDist = d;
      best = normalizeSlot(e.a, e.b);
    }
  }
  return best;
}

function DraftMark({ pair, color, text }: { pair: readonly [Point, Point]; color: string; text: string }) {
  const cx = (toPx(pair[0].x) + toPx(pair[1].x)) / 2;
  const cy = (toPx(pair[0].y) + toPx(pair[1].y)) / 2;
  return (
    <g className="draft-mark" pointerEvents="none">
      <circle cx={cx} cy={cy} r={15} fill="#0b0f1a" stroke={color} strokeWidth={3} />
      <text x={cx} y={cy} className="selection-symbol" fill={color}>{text}</text>
    </g>
  );
}

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <g transform="translate(18 -26)">
      <circle r={12} fill="#0b0f1a" stroke={color} strokeWidth={3} />
      <text className="badge-text" fill={color}>{text}</text>
    </g>
  );
}
