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
  /** 線を長押ししたとき（切る予定にする／取りやめる） */
  onPress: (slot: Slot) => void;
}

/** なぞり始められる、点の中心からの距離 */
const GRAB_R = 42;
/** 長押しを受け付ける、線からの距離 */
const PRESS_R = 26;
/** 長押しと判定するまでの時間 */
export const LONG_PRESS_MS = 450;
/** これ以上指が動いたら長押しではなく、なぞる操作とみなす */
const MOVE_TOL = 12;

interface Gesture {
  readonly start: { x: number; y: number };
  /** なぞり始めの点（点の近くで押したとき） */
  readonly node: Point | null;
  /** 長押しの対象の線（線の近くで押したとき） */
  readonly slot: Slot | null;
}
/** これ以上引っぱると隣のノードにつながる（1マスに対する割合） */
const SNAP_RATIO = 0.5;

interface Drag {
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
  const { game, packets, previews, activePlayer, interactive, onDraw, onPress } = props;
  const { width, height } = boardSize(game.config);
  const slots = allSlots(game.config);
  const { add: draftAdd, remove: draftRemove } = game.phase === 'edit' ? game.turnEdits : { add: null, remove: null };
  const removeKey = draftRemove ? edgeKey(draftRemove[0], draftRemove[1]) : null;
  const draftColor = playerStyle(activePlayer).color;

  const svgRef = useRef<SVGSVGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** 長押し中の場所（進み具合の輪を出す） */
  const [pressing, setPressing] = useState<{ x: number; y: number } | null>(null);

  const reset = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    gesture.current = null;
    setDrag(null);
    setPressing(null);
  };
  // 手番が終わったら操作の途中でも取りやめる
  useEffect(() => {
    if (!interactive) reset();
  }, [interactive]);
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
    // 点の真上は長押しの対象にしない（どの線か決められないため）
    const pressable = draftAdd ? [...game.edges, { a: draftAdd[0], b: draftAdd[1], owner: null }] : game.edges;
    const slot = nodeDist > NODE_R + 6 ? nearestEdge(pressable, at) : null;
    if (!node && !slot) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    reset();
    gesture.current = { start: at, node, slot };
    if (slot) {
      setPressing(at);
      pressTimer.current = setTimeout(() => {
        reset();
        navigator.vibrate?.(15);
        onPress(slot);
      }, LONG_PRESS_MS);
    }
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!g) return;
    const at = toSvg(e);
    if (!at) return;
    if (!drag && Math.hypot(at.x - g.start.x, at.y - g.start.y) < MOVE_TOL) return;
    // 動いたら長押しは取りやめ、点から始めていればなぞる操作
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
    setPressing(null);
    if (!g.node) {
      gesture.current = null;
      return;
    }
    setDrag({ from: g.node, at, to: dragTarget(game, g.node, at) });
  };

  const onPointerUp = () => {
    const done = drag?.to ? normalizeSlot(drag.from, drag.to) : null;
    reset();
    if (done) onDraw(done);
  };

  const stacks = new Map<string, PacketView[]>();
  for (const p of packets) {
    const k = nodeKey(p.position);
    stacks.set(k, [...(stacks.get(k) ?? []), p]);
  }

  return (
    <svg
      ref={svgRef}
      className={`board ${interactive ? 'editable' : ''} ${drag ? 'dragging' : ''}`}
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
        {draftAdd && (
          <line
            className="edge-draft"
            x1={toPx(draftAdd[0].x)} y1={toPx(draftAdd[0].y)} x2={toPx(draftAdd[1].x)} y2={toPx(draftAdd[1].y)}
            stroke={draftColor}
            strokeWidth={9}
            filter="url(#glow)"
          />
        )}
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

      {/* 下書きの印：つなぐ線は ＋、切る線は × */}
      {draftAdd && <DraftMark pair={draftAdd} color={draftColor} text="+" />}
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

      {drag && <DragLine drag={drag} color={draftColor} />}
      {pressing && (
        <circle className="press-ring" cx={pressing.x} cy={pressing.y} r={26} pathLength={100} pointerEvents="none" />
      )}
    </svg>
  );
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

/** 押した位置に最も近い線（PRESS_R 以内）。線は縦か横なので点と線分の距離で測る */
function nearestEdge(edges: readonly Edge[], at: { x: number; y: number }): Slot | null {
  let best: Slot | null = null;
  let bestDist = PRESS_R;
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
