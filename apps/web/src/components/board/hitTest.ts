import { edgeKey, inBounds, type Edge, type GameConfig, type GameState, type Point } from '@delipake/core';
import { CELL, MARGIN, NODE_R, toPx, type Slot } from '../../geometry';

/**
 * 盤面の当たり判定（どの点・どの線を押したか、どこまで引いたか）と、選んだ線の吹き出しの決め方。
 * 座標はすべて SVG 座標（1マス = CELL）。
 */

/** なぞり始められる、点の中心からの距離 */
export const GRAB_R = 42;
/** タップで線を選べる、線からの距離 */
export const SELECT_R = 30;
/** これ以上指が動いたら、タップではなくなぞる操作とみなす */
export const MOVE_TOL = 12;

export type Xy = { readonly x: number; readonly y: number };

export interface Gesture {
  readonly start: Xy;
  /** なぞり始めの点（点の近くで押したとき） */
  readonly node: Point | null;
  /** タップで選ぶ線の候補（線の近くで押したとき） */
  readonly slot: Slot | null;
}
/** これ以上引っぱると隣のノードにつながる（1マスに対する割合） */
export const SNAP_RATIO = 0.5;

export interface Drag {
  readonly from: Point;
  /** 指（ポインタ）の位置。SVG 座標 */
  readonly at: { x: number; y: number };
  /** つながる先の隣のノード。まだ届いていなければ null */
  readonly to: Point | null;
}

/**
 * 押した位置から、なぞり始める点（点の近くなら）と、タップで選ぶ線の候補（線の近くなら）を決める。
 * 点の真上はどの線か決められないので、線の候補にしない。
 */
export function pressTarget(
  config: Pick<GameConfig, 'width' | 'height'>,
  edges: readonly Pick<Edge, 'a' | 'b'>[],
  at: Xy,
): { node: Point | null; slot: Slot | null } {
  const near = { x: Math.round((at.x - MARGIN) / CELL), y: Math.round((at.y - MARGIN) / CELL) };
  const nodeDist = Math.hypot(at.x - toPx(near.x), at.y - toPx(near.y));
  const node = inBounds(config, near) && nodeDist <= GRAB_R ? near : null;
  const slot = nodeDist > NODE_R + 6 ? nearestEdge(edges, at) : null;
  return { node, slot };
}

export const sameSlot = (x: Slot, y: Slot) => edgeKey(x.a, x.b) === edgeKey(y.a, y.b);
export const asSlot = (pair: readonly [Point, Point] | null): Slot | null => (pair ? normalizeSlot(pair[0], pair[1]) : null);

export interface Bubble {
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
 * 文言は線の状態で変える：普通の線は「切る」、切る予定の線は「切るのをやめる」、
 * この手番でつないだ線は「つなぐのをやめる」、重ね塗りする線は「重ね塗りをやめる」。
 */
export function bubbleFor(
  game: GameState,
  slot: Slot,
  draftAdds: readonly (readonly [Point, Point])[],
  draftRemoves: readonly (readonly [Point, Point])[],
): Bubble {
  const removing = draftRemoves.some((p) => sameSlot(asSlot(p)!, slot));
  const adding = draftAdds.some((p) => sameSlot(asSlot(p)!, slot));
  const painted = adding && game.edges.some((e) => sameSlot(normalizeSlot(e.a, e.b), slot));
  const horizontal = slot.a.y === slot.b.y;
  const side = horizontal ? (slot.a.y === 0 ? 'down' : 'up') : slot.a.x === game.config.width - 1 ? 'left' : 'right';
  const x = (toPx(slot.a.x) + toPx(slot.b.x)) / 2;
  const y = (toPx(slot.a.y) + toPx(slot.b.y)) / 2;
  if (removing) return { label: '切るのをやめる', side, tone: 'undo', x, y };
  if (adding) return { label: painted ? '重ね塗りをやめる' : 'つなぐのをやめる', side, tone: 'undo', x, y };
  return { label: '✂ 切る', side, tone: 'cut', x, y };
}

/** 引っぱっている方向（縦か横の大きいほう）の隣のノード。半マス以上引いたら届いたとみなす */
export function dragTarget(game: GameState, from: Point, at: { x: number; y: number }): Point | null {
  const dx = at.x - toPx(from.x);
  const dy = at.y - toPx(from.y);
  if (Math.max(Math.abs(dx), Math.abs(dy)) < CELL * SNAP_RATIO) return null;
  const to = Math.abs(dx) >= Math.abs(dy)
    ? { x: from.x + Math.sign(dx), y: from.y }
    : { x: from.x, y: from.y + Math.sign(dy) };
  return inBounds(game.config, to) ? to : null;
}

/** allSlots と同じ向き（左上が a）にそろえる */
export function normalizeSlot(p: Point, q: Point): Slot {
  return p.x < q.x || p.y < q.y ? { a: p, b: q } : { a: q, b: p };
}

/** 押した位置に最も近い線（SELECT_R 以内）。線は縦か横なので点と線分の距離で測る */
export function nearestEdge(edges: readonly Pick<Edge, 'a' | 'b'>[], at: Xy): Slot | null {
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
