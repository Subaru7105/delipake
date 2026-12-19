import {
  checkBuild,
  isCheckpointPoint,
  checkpointsOf,
  edgeKey,
  edgesWithBuild,
  isFinished,
  packetOf,
  findRaceEdge,
  hasOwnLayer,
  inBounds,
  isAdjacent,
  ownEdges,
  samePoint,
  stockAfter,
  trapOf,
  type EdgePair,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceError,
  type RaceState,
} from '@delipake/core';
import { CELL, toPx, type Slot } from '../geometry';
import type { BubbleSide } from '../components/board/hitTest';

/**
 * 一斉レースの操作の決まり（画面に依存しない部分）。
 * - 構築：線のない所につなぐ・トラップの下書き。ストックの範囲で何本でも。線は毎ターン自動で全部回収される。
 * - 決定：一筆書きの道。離しても、道の先端（矢印）から続けて描ける。
 */

export const RACE_ERROR_TEXT: Record<RaceError, string> = {
  wrong_phase: '今はその操作はできません',
  unknown_player: '参加していません',
  already_finished: 'ゴールしたので、もう操作はありません',
  out_of_bounds: '盤面の外です',
  not_adjacent: '隣り合う点どうしだけつなげます',
  edge_not_found: 'そこには線がありません',
  same_edge_twice: '同じ場所は1回だけ操作できます',
  not_own: '回収できるのは自分の線だけです',
  already_linked: 'もう線があります（そのまま通れます）',
  no_trap: '片づける検問がありません',
  trap_on_checkpoint: '中継局とゴールには検問を置けません',
  no_stock: '手持ちの線がありません。つないだ線をやめると使えます',
  bad_route: '線のある所だけを通れます',
};

const pairOf = (slot: Slot): EdgePair => [slot.a, slot.b];
const sameKey = (p: EdgePair, slot: Slot) => edgeKey(p[0], p[1]) === edgeKey(slot.a, slot.b);

export type DraftResult = { ok: true; next: RaceBuild } | { ok: false; notice: string };

function checked(state: RaceState, player: PlayerId, next: RaceBuild): DraftResult {
  const error = checkBuild(state, player, next);
  return error ? { ok: false, notice: RACE_ERROR_TEXT[error] } : { ok: true, next };
}

/** なぞった（または「＋ つなぐ」を押した）場所に線をつなぐ。下書き済みの場所なら取りやめる */
export function drawBuild(state: RaceState, player: PlayerId, build: RaceBuild, slot: Slot): DraftResult {
  if (build.adds.some((p) => sameKey(p, slot))) {
    return { ok: true, next: { ...build, adds: build.adds.filter((p) => !sameKey(p, slot)) } };
  }
  if (build.removes.some((p) => sameKey(p, slot))) return { ok: false, notice: '回収する予定の線です。先に取りやめてください' };
  return checked(state, player, { ...build, adds: [...build.adds, pairOf(slot)] });
}

/** 選んだ自分の線を回収する。下書き済みの場所なら取りやめる */
export function recycleBuild(state: RaceState, player: PlayerId, build: RaceBuild, slot: Slot): DraftResult {
  if (build.removes.some((p) => sameKey(p, slot))) {
    return { ok: true, next: { ...build, removes: build.removes.filter((p) => !sameKey(p, slot)) } };
  }
  if (build.adds.some((p) => sameKey(p, slot))) {
    return { ok: true, next: { ...build, adds: build.adds.filter((p) => !sameKey(p, slot)) } };
  }
  return checked(state, player, { ...build, removes: [...build.removes, pairOf(slot)] });
}

/** 盤面にある自分の線をすべて回収する（まだ回収していない分を足す） */
export function recycleAllBuild(state: RaceState, player: PlayerId, build: RaceBuild): DraftResult {
  const keys = new Set(build.removes.map(([a, b]) => edgeKey(a, b)));
  const more = ownEdges(state.edges, player).filter((e) => !keys.has(edgeKey(e.a, e.b)));
  return checked(state, player, { ...build, removes: [...build.removes, ...more.map((e): EdgePair => [e.a, e.b])] });
}

/** 線をすべて手持ちに戻す：この構築でつなぐ予定の線を取りやめる（盤面に自分の線が残っていれば、それも回収する） */
export function returnAllBuild(state: RaceState, player: PlayerId, build: RaceBuild): DraftResult {
  return recycleAllBuild(state, player, { ...build, adds: [] });
}

/** この構築でつなぐ予定の線をすべて取りやめる */
export function cancelAddsBuild(build: RaceBuild): DraftResult {
  return { ok: true, next: { ...build, adds: [] } };
}

/** 盤面に残っている（まだ回収していない）自分の線の数 */
export function ownLeft(state: RaceState, player: PlayerId, build: RaceBuild): number {
  const keys = new Set(build.removes.map(([a, b]) => edgeKey(a, b)));
  return ownEdges(state.edges, player).filter((e) => !keys.has(edgeKey(e.a, e.b))).length;
}

/** 下書きを反映した後の、自分のトラップの位置（なければ null） */
export function draftTrap(state: RaceState, player: PlayerId, build: RaceBuild | null): Point | null {
  if (build && build.trap !== undefined) return build.trap;
  return trapOf(state, player)?.at ?? null;
}

/** 点を押して、トラップを仕掛ける・移す・回収する（そこにあれば回収、なければここへ） */
export function trapBuild(state: RaceState, player: PlayerId, build: RaceBuild, at: Point): DraftResult {
  const placed = trapOf(state, player)?.at ?? null;
  const current = draftTrap(state, player, build);
  const rest: RaceBuild = { adds: build.adds, removes: build.removes };
  const want: Point | null = current && samePoint(current, at) ? null : at;
  // 盤面のトラップと同じになるなら、下書きから外す
  const same = want === null ? placed === null : !!placed && samePoint(placed, want);
  return checked(state, player, same ? rest : { ...rest, trap: want });
}

/** 吹き出しのボタン1つ */
export interface RaceBubbleAction {
  readonly label: string;
  readonly tone: 'cut' | 'add' | 'undo';
  readonly kind: 'draw' | 'recycle' | 'recycleAll' | 'cancelAdds' | 'trap';
  /** 押せない（理由を見せるだけ） */
  readonly disabled?: true;
}

/** 構築中に選んだ場所（線か、線のない格子）の吹き出しのボタン */
export function raceBubbleActions(state: RaceState, player: PlayerId, build: RaceBuild, slot: Slot): RaceBubbleAction[] {
  const edge = findRaceEdge(state.edges, slot.a, slot.b);
  const own = !!edge && hasOwnLayer(edge, player);
  if (build.removes.some((p) => sameKey(p, slot))) {
    return [{ label: '回収をやめる', tone: 'undo', kind: 'recycle' }];
  }
  if (build.adds.some((p) => sameKey(p, slot))) {
    return [
      { label: 'つなぐのをやめる', tone: 'undo', kind: 'recycle' },
      ...(build.adds.length > 1 ? [{ label: `↺ 全部やめる +${build.adds.length}`, tone: 'cut', kind: 'cancelAdds' } as const] : []),
    ];
  }
  if (!edge) return [{ label: '＋ つなぐ', tone: 'add', kind: 'draw' }];
  // 重ね塗りはない：すでにある線はそのまま通れる
  if (!own) return [{ label: 'もう線があります（そのまま通れます）', tone: 'undo', kind: 'draw', disabled: true }];
  const left = ownLeft(state, player, build);
  return [
    { label: '♻ 回収 +1', tone: 'undo', kind: 'recycle' },
    ...(left > 1 ? [{ label: `♻ 全部回収 +${left}`, tone: 'cut', kind: 'recycleAll' } as const] : []),
  ];
}

/** 構築中に選んだ点の吹き出しのボタン（トラップ） */
export function trapBubbleActions(state: RaceState, player: PlayerId, build: RaceBuild, at: Point): RaceBubbleAction[] {
  const current = draftTrap(state, player, build);
  if (current && samePoint(current, at)) return [{ label: '🛡 検問を片づける', tone: 'undo', kind: 'trap' }];
  if (isCheckpointPoint(state, at)) return [{ label: '中継局・ゴールには置けません', tone: 'undo', kind: 'trap', disabled: true }];
  return [{ label: current ? '🛡 検問をここへ移す' : '🛡 検問を置く', tone: 'cut', kind: 'trap' }];
}

/** 吹き出しを出す向き：横の線なら上（上端なら下）、縦の線なら右（右端なら左） */
export function bubbleSide(state: RaceState, slot: Slot): BubbleSide {
  const horizontal = slot.a.y === slot.b.y;
  if (horizontal) return slot.a.y === 0 ? 'down' : 'up';
  return slot.a.x === state.config.width - 1 ? 'left' : 'right';
}

// ---------- 一筆書きの構築 ----------

/**
 * 一筆書きでなぞった点の列を、なぞり始めの下書き（base）に反映する。
 * 線のない所にだけ線をつなぐ。すでにある線（誰のものでも）と下書き済みの線は、そのまま通る。
 */
export function strokeBuild(state: RaceState, base: RaceBuild, path: readonly Point[]): RaceBuild {
  const taken = new Set([...state.edges.map((e) => edgeKey(e.a, e.b)), ...base.adds.map(([a, b]) => edgeKey(a, b))]);
  const adds = [...base.adds];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const key = edgeKey(a, b);
    if (taken.has(key)) continue;
    taken.add(key);
    adds.push(pairOf(normalizeSlotOf(a, b)));
  }
  return adds.length === base.adds.length ? base : { ...base, adds };
}

const normalizeSlotOf = (p: Point, q: Point): Slot => (p.x < q.x || p.y < q.y ? { a: p, b: q } : { a: q, b: p });

/**
 * 一筆書きの構築を1歩のばす・戻す。
 * - 1つ前の点へ戻ると、最後の1歩を消す（その1歩でつないだ線も取りやめる）
 * - 隣の点なら1歩のばす。回収する予定の線へは進まない
 * - 線のない所へ進むのに手持ちの線が足りなければ 'no_stock'
 * どれでもなければ null
 */
export function stepStroke(
  state: RaceState,
  player: PlayerId,
  base: RaceBuild,
  path: readonly Point[],
  to: Point,
): Point[] | 'no_stock' | null {
  const last = path.at(-1);
  if (!last || samePoint(last, to)) return null;
  const prev = path.at(-2);
  if (prev && samePoint(prev, to)) return path.slice(0, -1);
  if (!isAdjacent(last, to) || !inBounds(state.config, to)) return null;
  const key = edgeKey(last, to);
  if (base.removes.some(([a, b]) => edgeKey(a, b) === key)) return null;
  const next = [...path, to];
  return stockAfter(state, player, strokeBuild(state, base, next)) < 0 ? 'no_stock' : next;
}

/**
 * 指の位置（SVG 座標）まで一筆書きの構築をのばす。指が速く動いても1マスずつたどる。
 * 手持ちが尽きて進めなかったら noStock が true。
 */
export function followStroke(
  state: RaceState,
  player: PlayerId,
  base: RaceBuild,
  path: readonly Point[],
  at: { x: number; y: number },
): { path: Point[]; noStock: boolean } {
  let cur: Point[] = [...path];
  for (let guard = 0; guard < 64; guard++) {
    const last = cur.at(-1)!;
    const dx = at.x - toPx(last.x);
    const dy = at.y - toPx(last.y);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < CELL * 0.5) break;
    const to = Math.abs(dx) >= Math.abs(dy)
      ? { x: last.x + Math.sign(dx), y: last.y }
      : { x: last.x, y: last.y + Math.sign(dy) };
    const next = stepStroke(state, player, base, cur, to);
    if (next === 'no_stock') return { path: cur, noStock: true };
    if (!next) break;
    cur = next;
  }
  return { path: cur, noStock: false };
}

// ---------- 一筆書きの道 ----------

const edgeSet = (state: RaceState) => new Set(state.edges.map((e) => edgeKey(e.a, e.b)));

/**
 * 道を1歩のばす・戻す。
 * - 1つ前の点へ戻ると、最後の1歩を消す（なぞり直し）
 * - 線でつながった隣の点なら、1歩のばす
 * どちらでもなければ null
 */
export function stepRoute(state: RaceState, route: readonly Point[], to: Point): Point[] | null {
  const last = route.at(-1);
  if (!last || samePoint(last, to)) return null;
  const prev = route.at(-2);
  if (prev && samePoint(prev, to)) return route.slice(0, -1);
  if (!isAdjacent(last, to) || !edgeSet(state).has(edgeKey(last, to))) return null;
  if (route.length - 1 >= state.config.maxRouteSteps) return null;
  return [...route, to];
}

/**
 * 指の位置（SVG 座標）まで道をのばす。指が速く動いて何マスも離れても、1マスずつたどる。
 * 道の先端から縦か横の大きいほうへ半マス以上動いたら、その隣の点へ進む（線がなければ止まる）。
 */
export function followPointer(state: RaceState, route: readonly Point[], at: { x: number; y: number }): Point[] {
  let cur: Point[] = [...route];
  for (let guard = 0; guard < 64; guard++) {
    const last = cur.at(-1)!;
    const dx = at.x - toPx(last.x);
    const dy = at.y - toPx(last.y);
    if (Math.max(Math.abs(dx), Math.abs(dy)) < CELL * 0.5) break;
    const to = Math.abs(dx) >= Math.abs(dy)
      ? { x: last.x + Math.sign(dx), y: last.y }
      : { x: last.x, y: last.y + Math.sign(dy) };
    const next = stepRoute(state, cur, to);
    if (!next) break;
    cur = next;
  }
  return cur;
}

/** 道の途中の点を押したら、そこまで戻して続きを描く。道にない点なら null */
export function truncateRoute(route: readonly Point[], at: Point): Point[] | null {
  for (let i = route.length - 1; i >= 0; i--) if (samePoint(route[i]!, at)) return route.slice(0, i + 1);
  return null;
}

/** 道の上で通る自分の経由地点の番号（表示用） */
export function checkpointsOnRoute(state: RaceState, player: PlayerId, route: readonly Point[]): number[] {
  const packet = state.packets.find((p) => p.player === player);
  if (!packet) return [];
  const course = checkpointsOf(state, player);
  let next = packet.next;
  const hits: number[] = [];
  for (const p of route.slice(1)) {
    const cp = course[next];
    if (cp && samePoint(cp, p)) {
      hits.push(next);
      next += 1;
    }
  }
  return hits;
}

/** 構築中の目安：次の経由地点までの道 */
export interface CheckpointPlan {
  /** 「地点 1」「地点 2」「ゴール」 */
  readonly label: string;
  /** 足りない線の本数（0 ならもうつながっている） */
  readonly missing: number;
  /** その道の歩数 */
  readonly steps: number;
}

/**
 * 盤面と自分の下書きの線で、コマから次の経由地点へ行く道のうち、足りない線がいちばん少ない道
 * （同じなら歩数が少ない道）の、足りない本数と歩数。ゴールしていれば null。
 */
export function planToNextCheckpoint(state: RaceState, player: PlayerId, build: RaceBuild): CheckpointPlan | null {
  const packet = packetOf(state, player);
  if (!packet || isFinished(packet, state)) return null;
  const course = checkpointsOf(state, player);
  const target = course[packet.next]!;
  const label = packet.next === course.length - 1 ? 'ゴール' : `地点 ${packet.next + 1}`;
  const linked = new Set(edgesWithBuild(state, player, build).map((e) => edgeKey(e.a, e.b)));
  const { width, height } = state.config;
  const idx = (p: Point) => p.y * width + p.x;
  // 足りない線を先に、歩数を後に比べる（1本の不足は、どれだけ歩くより重い）
  const WEIGHT = width * height + 1;
  const best = new Array<number>(width * height).fill(Infinity);
  const done = new Array<boolean>(width * height).fill(false);
  best[idx(packet.position)] = 0;
  for (;;) {
    let cur = -1;
    for (let i = 0; i < best.length; i++) if (!done[i] && best[i]! < Infinity && (cur < 0 || best[i]! < best[cur]!)) cur = i;
    if (cur < 0) return null;
    const here = { x: cur % width, y: Math.floor(cur / width) };
    if (samePoint(here, target)) {
      const cost = best[cur]!;
      return { label, missing: Math.floor(cost / WEIGHT), steps: cost % WEIGHT };
    }
    done[cur] = true;
    for (const d of [{ x: 1, y: 0 }, { x: -1, y: 0 }, { x: 0, y: 1 }, { x: 0, y: -1 }]) {
      const next = { x: here.x + d.x, y: here.y + d.y };
      if (!inBounds(state.config, next)) continue;
      const cost = best[cur]! + 1 + (linked.has(edgeKey(here, next)) ? 0 : WEIGHT);
      if (cost < best[idx(next)]!) best[idx(next)] = cost;
    }
  }
}
