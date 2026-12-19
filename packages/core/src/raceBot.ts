import { edgeKey, inBounds, nodeKey, samePoint } from './board.js';
import {
  checkpointsOf,
  EMPTY_BUILD,
  findRaceEdge,
  hasOwnLayer,
  isFinished,
  isVirusLine,
  knownTraps,
  packetOf,
  raceStock,
  trapOf,
  virusReach,
  VIRUS_LAYER,
  VIRUS_STEPS,
  type RaceBuild,
  type RaceEdge,
  type RaceState,
} from './race.js';
import type { EdgePair, PlayerId, Point } from './types.js';

/**
 * 一斉レースのボット。
 * - 構築：経由地点を順にたどる「安い道」（線のある所は安く、ない所は高い）を探し、
 *   現在地に近い順に足りない線をつなぐ。ストックが足りなければ、道に使わない自分の線を回収する。
 *   余ったら、道に使うほかの人の線（持ち主が回収するかもしれない）を重ね塗りして守る。
 *   aggression の確率で、先を行く相手の道の少し先にトラップを仕掛ける（踏まれて見つかったら移す）。
 *   caution の確率で、自分の道の近くで目覚めているウイルスが自分の線だけでつながっていれば、回収して眠らせる。
 *   眠らせられないウイルスが道の近くで動きそうなら、caution の確率で、ウイルスが踏みそうな点に検問を置いて足止めする
 *   （妨害よりこちらを先にする。自分の検問は自分のパケットを止めないので、自分の道の上でもよい）。
 * - 決定：今ある線だけで通れる範囲で、次の経由地点（さらにその先）へいちばん近づく道を選ぶ。
 *   見えているほかの人のトラップは、遠回りが短ければ避ける（見えていないトラップは知らない）。
 */

export interface RaceBotOptions {
  /** 0〜1。トラップで妨害する確率 */
  readonly aggression?: number;
  /** 0〜1。自分の道の近くで目覚めたウイルスを、自分の線を回収して眠らせる・検問で足止めする確率（既定 0.7） */
  readonly caution?: number;
  /** 0〜1 の乱数。テストで固定するために差し替えられる */
  readonly random?: () => number;
}

/** 線のない所を通る道の重み（線のある所は1） */
const MISSING_COST = 3;
/** 道を選ぶときの揺らぎの大きさ（1マス分の重みに対して） */
const PATH_NOISE = 0.9;
/** 見えているトラップの点を通る重み（避けられるなら避ける） */
const TRAP_COST = 6;
/** 目覚めているウイルスの近く（2歩以内）を通る重み。ウイルスのいる点ほど重い */
const VIRUS_NEAR_COST = [4, 3, 2] as const;
/** 眠っているウイルスの点（つなぐと目覚めさせる）を通る重み */
const DORMANT_VIRUS_COST = 1;

const DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

function neighbors(state: RaceState, p: Point): Point[] {
  return DIRS.map((d) => ({ x: p.x + d.x, y: p.y + d.y })).filter((q) => inBounds(state.config, q));
}

/**
 * start から goal までの最安の道（点列。start を含む）。線のある所は edgeCost、ない所は missingCost。
 * 同じ重みなら右（ゴールの方向）へ進む道を優先するよう、隣を見る順を固定している。
 */
function cheapestPath(
  state: RaceState,
  keys: ReadonlySet<string>,
  start: Point,
  goal: Point,
  missingCost: number,
  noise?: (key: string) => number,
  /** 通るのを避ける点（そこへ入る重み。Infinity なら通れない。行き先そのものは除く） */
  avoid?: ReadonlyMap<string, number>,
): Point[] | null {
  const dist = new Map<string, number>([[nodeKey(start), 0]]);
  const prev = new Map<string, Point>();
  const queue: { p: Point; d: number }[] = [{ p: start, d: 0 }];
  while (queue.length > 0) {
    queue.sort((a, b) => a.d - b.d);
    const { p, d } = queue.shift()!;
    if (d > (dist.get(nodeKey(p)) ?? Infinity)) continue;
    if (samePoint(p, goal)) break;
    for (const q of neighbors(state, p)) {
      const key = edgeKey(p, q);
      const extra = samePoint(q, goal) ? 0 : (avoid?.get(nodeKey(q)) ?? 0);
      const cost = (keys.has(key) ? 1 : missingCost) + (noise?.(key) ?? 0) + extra;
      if (!Number.isFinite(cost)) continue;
      const nd = d + cost;
      if (nd < (dist.get(nodeKey(q)) ?? Infinity)) {
        dist.set(nodeKey(q), nd);
        prev.set(nodeKey(q), p);
        queue.push({ p: q, d: nd });
      }
    }
  }
  if (!dist.has(nodeKey(goal))) return null;
  const path: Point[] = [goal];
  let cur = goal;
  while (!samePoint(cur, start)) {
    cur = prev.get(nodeKey(cur))!;
    path.push(cur);
  }
  return path.reverse();
}

/**
 * 現在地から残りの経由地点をすべてたどる、計画上の道。
 * random を渡すと、ほぼ同じ安さの道からランダムに選ぶ（ボットごとに道がばらけて、同着が減る）。
 */
export function plannedPath(
  state: RaceState,
  player: PlayerId,
  edges: readonly RaceEdge[] = state.edges,
  random?: () => number,
): Point[] {
  const packet = packetOf(state, player);
  if (!packet || isFinished(packet, state)) return [];
  const keys = new Set(edges.map((e) => edgeKey(e.a, e.b)));
  const weights = new Map<string, number>();
  const noise = random
    ? (key: string) => {
        if (!weights.has(key)) weights.set(key, random() * PATH_NOISE);
        return weights.get(key)!;
      }
    : undefined;
  const avoid = hazardCosts(state, player);
  let path: Point[] = [packet.position];
  for (const cp of checkpointsOf(state, player).slice(packet.next)) {
    const leg = cheapestPath(state, keys, path.at(-1)!, cp, MISSING_COST, noise, avoid);
    if (!leg) break;
    path = [...path, ...leg.slice(1)];
  }
  return path;
}

/** 避けたい点の重み：その人に見えている、ほかの人のトラップと、ウイルスの近く */
function hazardCosts(state: RaceState, player: PlayerId): Map<string, number> {
  const costs = new Map<string, number>();
  const add = (key: string, cost: number) => costs.set(key, Math.max(costs.get(key) ?? 0, cost));
  for (const t of knownTraps(state, player)) if (t.owner !== player) add(nodeKey(t.at), TRAP_COST);
  for (const [key, d] of virusReach(state, VIRUS_NEAR_COST.length - 1)) add(key, VIRUS_NEAR_COST[d] ?? 0);
  for (const v of state.viruses) if (v.state === 'dormant') add(nodeKey(v.at), DORMANT_VIRUS_COST);
  return costs;
}

const pairsOf = (path: readonly Point[]): EdgePair[] => path.slice(1).map((p, i) => [path[i]!, p] as const);

export function decideRaceBuild(state: RaceState, player: PlayerId, options: RaceBotOptions = {}): RaceBuild {
  const packet = packetOf(state, player);
  if (state.phase !== 'build' || !packet || isFinished(packet, state)) return EMPTY_BUILD;
  const random = options.random ?? Math.random;
  const path = plannedPath(state, player, state.edges, random);
  const pathPairs = pairsOf(path);
  const onPath = new Set(pathPairs.map(([a, b]) => edgeKey(a, b)));

  let stock = raceStock(state, player);
  const adds: EdgePair[] = [];
  const removes: EdgePair[] = [];

  // 安全：道の近くで目覚めているウイルスを、自分の線を回収して切り離す（眠らせる）
  const calm = random() < (options.caution ?? 0.7) ? virusCutEdges(state, player, path, onPath) : [];
  for (const e of calm) {
    removes.push([e.a, e.b]);
    stock += 1;
  }
  const calmed = new Set(calm.map((e) => edgeKey(e.a, e.b)));

  // 道に使わない自分の線は回収できる（先に要らない順＝遠い後ろの線から）
  const spare = state.edges
    .filter((e) => hasOwnLayer(e, player) && !onPath.has(edgeKey(e.a, e.b)) && !calmed.has(edgeKey(e.a, e.b)))
    .sort((x, y) => Math.min(x.a.x, x.b.x) - Math.min(y.a.x, y.b.x));
  const recycle = () => {
    const e = spare.shift();
    if (!e) return false;
    removes.push([e.a, e.b]);
    stock += 1;
    return true;
  };

  // 足りない線を現在地に近い順に。回収できる線がなければ、道のずっと先に置いた自分の線を回収して手前に回す
  const taken = new Set<string>();
  const recycleAhead = (from: number) => {
    for (let j = pathPairs.length - 1; j > from; j--) {
      const [a, b] = pathPairs[j]!;
      const e = findRaceEdge(state.edges, a, b);
      if (!e || !hasOwnLayer(e, player) || taken.has(edgeKey(a, b))) continue;
      taken.add(edgeKey(a, b));
      removes.push([a, b]);
      stock += 1;
      return true;
    }
    return false;
  };
  // 経由地点まで行って引き返す道では、同じ線が2回出てくる
  const adding = new Set<string>();
  for (let i = 0; i < pathPairs.length; i++) {
    const [a, b] = pathPairs[i]!;
    const key = edgeKey(a, b);
    if (adding.has(key)) continue;
    if (findRaceEdge(state.edges, a, b)) {
      if (taken.has(key)) break;
      continue;
    }
    if (stock === 0 && !recycle() && !recycleAhead(i)) break;
    adds.push([a, b]);
    adding.add(key);
    stock -= 1;
  }

  // 守り：道の手前の、ほかの人の線だけの線を重ね塗り（残りは次のターンへ取っておくため2本まで）
  const used = new Set([...adds, ...removes].map(([a, b]) => edgeKey(a, b)));
  let guards = 0;
  for (const [a, b] of pathPairs) {
    if (stock <= 0 || guards >= 2) break;
    const e = findRaceEdge(state.edges, a, b);
    // 初期線とウイルスの線は誰も回収できないので、守らなくてよい
    const removable = !!e && e.layers.every((l) => l !== null && l !== player && l !== VIRUS_LAYER);
    if (!e || !removable || used.has(edgeKey(a, b))) {
      if (taken.has(edgeKey(a, b))) break;
      continue;
    }
    adds.push([a, b]);
    used.add(edgeKey(a, b));
    stock -= 1;
    guards += 1;
  }

  // 守り（ウイルス）：道の近くで動きそうなウイルスが踏みそうな点に検問を置く
  const own = trapOf(state, player);
  const guard = virusTrapTarget(state, player, path, adds, removes, own);
  if (guard && random() < (options.caution ?? 0.7)) return { adds, removes, trap: guard };

  // 妨害：トラップがなければ仕掛け、踏まれて見つかったトラップは移す
  if ((!own || own.revealed) && random() < (options.aggression ?? 0)) {
    const at = trapTarget(state, player, new Set(path.map(nodeKey)));
    if (at) return { adds, removes, trap: at };
  }
  return { adds, removes };
}

/** 道の近く（回線で3歩以内）にいるウイルスのうち、この締め切りで目覚めているもの */
const VIRUS_CALM_STEPS = 3;

/**
 * 回収すればウイルスを眠らせられる自分の線。対象は、この締め切りで目覚めている（休みが明ける）ウイルスで、
 * 自分の道か現在地から回線で3歩以内にいて、つながっている線がすべて自分だけの線で、道に使っていないもの。
 */
function virusCutEdges(state: RaceState, player: PlayerId, path: readonly Point[], onPath: ReadonlySet<string>): RaceEdge[] {
  const near = new Set(path.map(nodeKey));
  const out: RaceEdge[] = [];
  for (const v of state.viruses) {
    const threat = v.state === 'active' || (v.state === 'resting' && v.restUntil < state.turn);
    if (!threat) continue;
    // ウイルスの線は眠りに関係しないので、プレイヤーの線と初期線だけを見る
    const touching = state.edges.filter((e) => !isVirusLine(e) && (samePoint(e.a, v.at) || samePoint(e.b, v.at)));
    if (touching.length === 0) continue;
    if (!touching.every((e) => e.layers.length === 1 && e.layers[0] === player && !onPath.has(edgeKey(e.a, e.b)))) continue;
    // 回線で3歩以内に、自分の道の点があるか
    const queue: [Point, number][] = [[v.at, 0]];
    const seen = new Set([nodeKey(v.at)]);
    let close = false;
    while (queue.length > 0 && !close) {
      const [p, d] = queue.shift()!;
      if (near.has(nodeKey(p))) close = true;
      if (d >= VIRUS_CALM_STEPS) continue;
      for (const e of state.edges) {
        const q = samePoint(e.a, p) ? e.b : samePoint(e.b, p) ? e.a : null;
        if (!q || seen.has(nodeKey(q))) continue;
        seen.add(nodeKey(q));
        queue.push([q, d + 1]);
      }
    }
    if (close) out.push(...touching);
  }
  return out;
}

/** 検問でウイルスを足止めしにいくのは、ウイルスがこの確率以上で踏む点があるとき */
const VIRUS_TRAP_MIN_CATCH = 0.3;
/** ウイルスの動きを読む歩数（最初の数歩で止められなければ、道に来る前に止められない） */
const VIRUS_TRAP_LOOKAHEAD = 3;

/**
 * 検問でウイルスを足止めする点。この構築のあとも動けるウイルス（目覚めている・休みが明ける・自分の線で目覚める）のうち、
 * 自分の道から回線で3歩以内にいるものについて、最初の数歩で踏む確率がいちばん高い点を選ぶ。
 * 今の検問（見つかっていない）がすでに同じくらい効いているなら、動かさない（null）。
 */
function virusTrapTarget(
  state: RaceState,
  player: PlayerId,
  path: readonly Point[],
  adds: readonly EdgePair[],
  removes: readonly EdgePair[],
  own: ReturnType<typeof trapOf>,
): Point | null {
  if (state.viruses.length === 0) return null;
  // この構築のあとの線（ほかの人の構築はわからないので、今の線に自分の分だけ足し引きする）
  const gone = new Set(removes.map(([a, b]) => edgeKey(a, b)));
  const kept = state.edges.filter((e) => !(gone.has(edgeKey(e.a, e.b)) && e.layers.length === 1 && e.layers[0] === player));
  const pairs: EdgePair[] = [...kept.map((e) => [e.a, e.b] as const), ...adds];
  // ウイルスを起こすのは、プレイヤーの線と初期線だけ
  const waking = new Set(
    [...kept.filter((e) => !isVirusLine(e)).map((e) => [e.a, e.b] as const), ...adds].flatMap(([a, b]) => [nodeKey(a), nodeKey(b)]),
  );
  const links = new Map<string, Point[]>();
  const link = (a: Point, b: Point) => {
    const k = nodeKey(a);
    if (!links.has(k)) links.set(k, []);
    links.get(k)!.push(b);
  };
  for (const [a, b] of pairs) {
    link(a, b);
    link(b, a);
  }
  const blocked = new Set(state.players.flatMap((id) => checkpointsOf(state, id).map(nodeKey)));
  const near = new Set(path.map(nodeKey));
  const busy = new Set(state.packets.map((p) => nodeKey(p.position)));

  const catchAt = new Map<string, number>();
  for (const v of state.viruses) {
    const touched = waking.has(nodeKey(v.at));
    const moving =
      touched &&
      (v.state === 'active' || (v.state === 'resting' && v.restUntil < state.turn) || v.state === 'dormant');
    if (!moving) continue;
    if (!closeTo(links, v.at, near, VIRUS_CALM_STEPS)) continue;
    // 最初の数歩で、それぞれの点を（はじめて）踏む確率。戻らない向きを等しい確率で選ぶ
    const visit = (at: Point, prev: Point | null, prob: number, depth: number, seen: ReadonlySet<string>) => {
      if (depth === 0) return;
      const options = (links.get(nodeKey(at)) ?? []).filter((q) => !blocked.has(nodeKey(q)));
      const forward = options.filter((q) => !prev || !samePoint(q, prev));
      const pool = forward.length > 0 ? forward : options;
      for (const q of pool) {
        const k = nodeKey(q);
        const p = prob / pool.length;
        if (!seen.has(k)) catchAt.set(k, (catchAt.get(k) ?? 0) + p);
        visit(q, at, p, depth - 1, new Set([...seen, k]));
      }
    };
    visit(v.at, v.prev, 1, Math.min(VIRUS_TRAP_LOOKAHEAD, VIRUS_STEPS), new Set([nodeKey(v.at)]));
  }
  let best: { key: string; p: number } | null = null;
  for (const [key, p] of catchAt) {
    if (busy.has(key)) continue;
    if (!best || p > best.p + 1e-9) best = { key, p };
  }
  if (!best || best.p < VIRUS_TRAP_MIN_CATCH) return null;
  if (own && !own.revealed && (catchAt.get(nodeKey(own.at)) ?? 0) >= best.p * 0.8) return null;
  const [x, y] = best.key.split(',').map(Number) as [number, number];
  return { x, y };
}

/** from から回線で steps 歩以内に、targets の点があるか */
function closeTo(links: ReadonlyMap<string, Point[]>, from: Point, targets: ReadonlySet<string>, steps: number): boolean {
  const queue: [Point, number][] = [[from, 0]];
  const seen = new Set([nodeKey(from)]);
  while (queue.length > 0) {
    const [p, d] = queue.shift()!;
    if (targets.has(nodeKey(p))) return true;
    if (d >= steps) continue;
    for (const q of links.get(nodeKey(p)) ?? []) {
      if (seen.has(nodeKey(q))) continue;
      seen.add(nodeKey(q));
      queue.push([q, d + 1]);
    }
  }
  return false;
}

/** いちばん先を行く相手の計画上の道の、2〜5歩先の点（自分の道と、誰かの今いる点・経由地点は避ける） */
function trapTarget(state: RaceState, player: PlayerId, mine: ReadonlySet<string>): Point | null {
  const me = packetOf(state, player)!;
  const progress = (id: PlayerId) => {
    const p = packetOf(state, id)!;
    return p.next * 100 + p.position.x;
  };
  const rivals = state.packets
    .filter((p) => p.player !== player && !isFinished(p, state) && progress(p.player) >= progress(me.player))
    .sort((a, b) => progress(b.player) - progress(a.player));
  const busy = new Set([
    ...state.packets.map((p) => nodeKey(p.position)),
    ...state.players.flatMap((id) => checkpointsOf(state, id).map(nodeKey)),
  ]);
  for (const rival of rivals) {
    for (const p of plannedPath(state, rival.player).slice(2, 6)) {
      if (mine.has(nodeKey(p)) || busy.has(nodeKey(p))) continue;
      return p;
    }
  }
  return null;
}

/**
 * 今ある線だけで通れる道を決める。次の経由地点まで行けるなら行き、さらにその先も同じように続ける。
 * 行けなければ、通れる範囲で残りの道が最も安くなる点まで進む。
 */
export function decideRaceRoute(state: RaceState, player: PlayerId): Point[] {
  const packet = packetOf(state, player);
  if (!packet || state.phase !== 'route' || isFinished(packet, state)) return packet ? [packet.position] : [];
  const keys = new Set(state.edges.map((e) => edgeKey(e.a, e.b)));
  const avoid = hazardCosts(state, player);
  let route: Point[] = [packet.position];
  const course = checkpointsOf(state, player);
  for (let next = packet.next; next < course.length; next++) {
    const from = route.at(-1)!;
    const cp = course[next]!;
    const direct = cheapestPath(state, keys, from, cp, Infinity, undefined, avoid);
    if (direct && route.length - 1 + direct.length - 1 <= state.config.maxRouteSteps) {
      route = [...route, ...direct.slice(1)];
      continue;
    }
    // 届かない：通れる範囲のうち、残りの道（線のない所は高い）が最も安い点へ
    const reach = reachable(state, keys, from);
    let best: { p: Point; cost: number; steps: number } | null = null;
    for (const [k, steps] of reach) {
      const [x, y] = k.split(',').map(Number) as [number, number];
      const p = { x, y };
      const rest = cheapestPath(state, keys, p, cp, MISSING_COST);
      if (!rest) continue;
      const cost = pathCost(keys, rest);
      if (!best || cost < best.cost || (cost === best.cost && steps < best.steps)) best = { p, cost, steps };
    }
    if (best && !samePoint(best.p, from)) {
      const go = cheapestPath(state, keys, from, best.p, Infinity, undefined, avoid)!;
      route = [...route, ...go.slice(1)].slice(0, state.config.maxRouteSteps + 1);
    }
    break;
  }
  return route;
}

function pathCost(keys: ReadonlySet<string>, path: readonly Point[]): number {
  let c = 0;
  for (let i = 1; i < path.length; i++) c += keys.has(edgeKey(path[i - 1]!, path[i]!)) ? 1 : MISSING_COST;
  return c;
}

/** 線だけを通って行ける点と、そこまでの歩数 */
function reachable(state: RaceState, keys: ReadonlySet<string>, from: Point): Map<string, number> {
  const seen = new Map<string, number>([[nodeKey(from), 0]]);
  const queue: Point[] = [from];
  while (queue.length > 0) {
    const p = queue.shift()!;
    for (const q of neighbors(state, p)) {
      if (!keys.has(edgeKey(p, q)) || seen.has(nodeKey(q))) continue;
      seen.set(nodeKey(q), seen.get(nodeKey(p))! + 1);
      queue.push(q);
    }
  }
  return seen;
}
