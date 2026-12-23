import { edgeKey, inBounds, nodeKey, samePoint } from './board.js';
import {
  checkpointsOf,
  EMPTY_BUILD,
  findRaceEdge,
  hasSignature,
  hasVpn,
  isFinished,
  isSigner,
  isVpnUser,
  usableEdges,
  VPN_MAX_CLAIMS,
  knownTraps,
  packetOf,
  raceStock,
  trapOf,
  virusReach,
  VIRUS_STEPS,
  type RaceBuild,
  type RaceEdge,
  type RaceState,
} from './race.js';
import type { EdgePair, PlayerId, Point } from './types.js';

/**
 * 一斉レースのボット。
 * - 構築：経由地点を順にたどる「安い道」（線のある所は安く、ない所は高い）を探し、
 *   現在地に近い順に、ストックの続くかぎり足りない線をつなぐ（線は毎ターン自動で全部回収されるので、回収・重ね塗りはしない）。
 *   aggression の確率で、先を行く相手の道の少し先にトラップを仕掛ける（トラップも毎ターン自動で回収されるので、毎ターン置き直す）。
 *   引っかかった相手は盾をもらうので、盾を持っている相手（盾が増えない）を先に狙う。
 *   電子署名をまだ持っている相手は、検問を素通りする（署名を使わせて1歩短くするだけ）ので後回しにする。
 *   自分が電子署名を選んでいたら、検問は置かない。
 *   道の近くでウイルスが動きそうなら、caution の確率で、ウイルスが踏みそうな点に検問を置いて足止めする
 *   （自分が盾を持っていれば、ぶつかっても再送されないので、確率を下げ、ウイルスの近くを通ることもあまり嫌わない）
 *   （妨害よりこちらを先にする。自分の検問は自分のパケットを止めないので、自分の道の上でもよい）。
 * - 決定：今ある線だけで通れる範囲で、次の経由地点（さらにその先）へいちばん近づく道を選ぶ。
 *   見えているほかの人のトラップは、遠回りが短ければ避ける（見えていないトラップは知らない）。
 */

export interface RaceBotOptions {
  /** 0〜1。トラップで妨害する確率 */
  readonly aggression?: number;
  /** 0〜1。自分の道の近くで動きそうなウイルスを、検問で足止めする確率（既定 0.7） */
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
/** 目覚めているウイルスの近く（動ける3歩以内）を通る重み。ウイルスのいる点ほど重い */
const VIRUS_NEAR_COST = [4, 3, 2, 1] as const;
/** 盾を持っているときの重み（ぶつかっても再送されず、そのターン止まるだけなので軽い） */
const VIRUS_NEAR_COST_SHIELDED = [2, 1.5, 1, 0.5] as const;
/** 盾を持っているときに、ウイルスを検問で足止めしにいく確率の倍率 */
const SHIELDED_CAUTION = 0.4;

const hasShield = (state: RaceState, player: PlayerId): boolean => (state.shields ?? []).includes(player);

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

/** 避けたい点の重み：その人に見えている、ほかの人のトラップと、ウイルスの近く（盾を持っていれば軽く見る） */
function hazardCosts(state: RaceState, player: PlayerId): Map<string, number> {
  const costs = new Map<string, number>();
  const add = (key: string, cost: number) => costs.set(key, Math.max(costs.get(key) ?? 0, cost));
  for (const t of knownTraps(state, player)) if (t.owner !== player) add(nodeKey(t.at), TRAP_COST);
  const near = hasShield(state, player) ? VIRUS_NEAR_COST_SHIELDED : VIRUS_NEAR_COST;
  for (const [key, d] of virusReach(state, near.length - 1)) add(key, near[d] ?? 0);
  return costs;
}

const pairsOf = (path: readonly Point[]): EdgePair[] => path.slice(1).map((p, i) => [path[i]!, p] as const);

export function decideRaceBuild(state: RaceState, player: PlayerId, options: RaceBotOptions = {}): RaceBuild {
  const packet = packetOf(state, player);
  if (state.phase !== 'build' || !packet || isFinished(packet, state)) return EMPTY_BUILD;
  const random = options.random ?? Math.random;
  const path = plannedPath(state, player, state.edges, random);
  const pathPairs = pairsOf(path);

  // 線は毎ターン自動で全部回収されるので、構築の時点で盤面にあるのは初期線とウイルスの線だけ。
  // 足りない線を現在地に近い順に、ストックの続くかぎりつなぐ
  let stock = raceStock(state, player);
  const adds: EdgePair[] = [];
  // 経由地点まで行って引き返す道では、同じ線が2回出てくる
  const adding = new Set<string>();
  for (const [a, b] of pathPairs) {
    const key = edgeKey(a, b);
    if (adding.has(key) || findRaceEdge(state.edges, a, b)) continue;
    if (stock === 0) break;
    adds.push([a, b]);
    adding.add(key);
    stock -= 1;
  }

  // 電子署名を選んだ人は、この試合では検問を置けない
  if (isSigner(state, player)) return { adds };
  // VPN を選んだ人も検問は置けない。1試合1回、道を長くつなげたターンに使う
  if (isVpnUser(state, player)) {
    if (!hasVpn(state, player)) return { adds };
    const claims = vpnClaims(state, pathPairs, adds);
    return shouldUseVpn(state, claims.reach, random) ? { adds, vpn: claims.claims } : { adds };
  }

  // 守り（ウイルス）：道の近くで動きそうなウイルスが踏みそうな点に検問を置く
  const own = trapOf(state, player);
  const guard = virusTrapTarget(state, player, path, adds, own);
  // 盾を持っていれば、ウイルスに当たっても再送されないので、守りに検問を使うことは減らす
  const caution = (options.caution ?? 0.7) * (hasShield(state, player) ? SHIELDED_CAUTION : 1);
  if (guard && random() < caution) return { adds, trap: guard };

  // 妨害：トラップは毎ターン自動で回収されるので、構築のたびに置き直す。
  // 引っかかった相手は盾をもらうので、もう盾を持っている相手（盾が増えない）を先に狙う。
  // 持っていない相手でもためらわない（試算では、ためらうと検問が減って損だった）
  if ((!own || own.revealed) && random() < (options.aggression ?? 0)) {
    const at = trapTarget(state, player, new Set(path.map(nodeKey)));
    if (at) return { adds, trap: at };
  }
  return { adds };
}

/** ボットが VPN を使うのは、このターンに続けて進める歩数がこれ以上のとき（遅いターンは短くても使う） */
const VPN_MIN_REACH = 6;
const VPN_LATE_TURN = 7;
const VPN_LATE_REACH = 3;
/** 条件を満たしたターンに VPN を使う確率（毎回すぐ使わず、ばらけさせる） */
const VPN_CHANCE = 0.5;

/**
 * 計画の道のうち、現在地から続けて進める部分（つなぐ線と初期線だけでつながる所まで。ウイルスの線で切れる）の長さと、
 * その中の初期線（VPN にする線）
 */
function vpnClaims(state: RaceState, pathPairs: readonly EdgePair[], adds: readonly EdgePair[]): { reach: number; claims: EdgePair[] } {
  const adding = new Set(adds.map(([a, b]) => edgeKey(a, b)));
  const claims: EdgePair[] = [];
  const seen = new Set<string>();
  let reach = 0;
  for (const [a, b] of pathPairs) {
    const key = edgeKey(a, b);
    const e = findRaceEdge(state.edges, a, b);
    const initial = !!e && e.layers.every((l) => l === null);
    if (!adding.has(key) && !initial) break;
    reach += 1;
    if (initial && !seen.has(key) && claims.length < VPN_MAX_CLAIMS) {
      seen.add(key);
      claims.push([a, b]);
    }
  }
  return { reach, claims };
}

function shouldUseVpn(state: RaceState, reach: number, random: () => number): boolean {
  if (state.turn >= state.config.maxTurns - 1) return reach > 0;
  if (state.turn >= VPN_LATE_TURN) return reach >= VPN_LATE_REACH && random() < VPN_CHANCE;
  return state.turn >= 2 && reach >= VPN_MIN_REACH && random() < VPN_CHANCE;
}

/** 検問で足止めしにいくのは、自分の道から回線でこの歩数以内にいるウイルス */
const VIRUS_NEAR_STEPS = 3;

/** 検問でウイルスを足止めしにいくのは、ウイルスがこの確率以上で踏む点があるとき */
const VIRUS_TRAP_MIN_CATCH = 0.3;
/** ウイルスの動きを読む歩数（最初の数歩で止められなければ、道に来る前に止められない） */
const VIRUS_TRAP_LOOKAHEAD = 3;

/**
 * 検問でウイルスを足止めする点。この構築のあとに動けるウイルス（休みが明けるものを含む）のうち、
 * 自分の道から回線で3歩以内にいるものについて、最初の数歩で踏む確率がいちばん高い点を選ぶ。
 * 今の検問（見つかっていない）がすでに同じくらい効いているなら、動かさない（null）。
 */
function virusTrapTarget(
  state: RaceState,
  player: PlayerId,
  path: readonly Point[],
  adds: readonly EdgePair[],
  own: ReturnType<typeof trapOf>,
): Point | null {
  if (state.viruses.length === 0) return null;
  // この構築のあとの線（ほかの人の構築はわからないので、今の線に自分の分だけ足す）
  const pairs: EdgePair[] = [...state.edges.map((e) => [e.a, e.b] as const), ...adds];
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
    const moving = v.state === 'active' || v.restUntil < state.turn;
    if (!moving) continue;
    if (!closeTo(links, v.at, near, VIRUS_NEAR_STEPS)) continue;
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

/**
 * 先を行く相手の計画上の道の、2〜5歩先の点（自分の道と、誰かの今いる点・経由地点は避ける）。
 * 盾を持っている相手（引っかけても盾が増えない）を先に、その中では先を行く順に狙う。
 */
/** チュートリアルのヒント：相手が通りそうで、検問を置ける点（ボットの妨害と同じ選び方）。なければ null */
export function suggestRaceTrap(state: RaceState, player: PlayerId): Point | null {
  return trapTarget(state, player, new Set());
}

function trapTarget(state: RaceState, player: PlayerId, mine: ReadonlySet<string>): Point | null {
  const me = packetOf(state, player)!;
  const progress = (id: PlayerId) => {
    const p = packetOf(state, id)!;
    return p.next * 100 + p.position.x;
  };
  const rivals = state.packets
    .filter((p) => p.player !== player && !isFinished(p, state) && progress(p.player) >= progress(me.player))
    // 電子署名をまだ持っている相手は素通りするので後回し。その次に、盾を持っている相手を先に
    .sort(
      (a, b) =>
        Number(hasSignature(state, a.player)) - Number(hasSignature(state, b.player)) ||
        Number(hasShield(state, b.player)) - Number(hasShield(state, a.player)) ||
        progress(b.player) - progress(a.player),
    );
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
  // ほかの人の VPN の線は通れない
  const keys = new Set(usableEdges(state.edges, player).map((e) => edgeKey(e.a, e.b)));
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
