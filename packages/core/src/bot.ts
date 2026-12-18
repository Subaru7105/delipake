import { EdgeIndex, edgeKey, inBounds, nodeKey, samePoint } from './board.js';
import { DIRS, step } from './direction.js';
import { addLimit, layersOf } from './game.js';
import type { Dir, EdgePair, GameState, Packet, PlayerId, Point } from './types.js';

/** ボットの1手番の判断 */
export interface BotMove {
  /** 進む方向（矢印） */
  readonly aim: Dir;
  /** つなぐ線（ためた数に応じて複数。なければ空）。すでに線がある場所は重ね塗り */
  readonly adds: readonly EdgePair[];
  /** 切る線（なければ空） */
  readonly removes: readonly EdgePair[];
}

export interface BotOptions {
  /** 0以上1未満の乱数。テストでは固定の列を渡す */
  readonly rng?: () => number;
  /** 他人の線を切って邪魔をする確率（0〜1） */
  readonly aggression?: number;
  /** 次の1歩に線があるとき、何もせずパスしてつなぐ回数をためる確率（0〜1） */
  readonly saving?: number;
}

/** 1歩の重み。線がない場所は「つなぐ」手間の分だけわずかに重くする（歩数が最優先） */
const STEP = 100;
const MISSING = 1;
/** 先回りして線をつなぐ／進路を読むときに見る最大の歩数 */
const LOOKAHEAD = 12;

interface RouteMap {
  readonly state: GameState;
  readonly edges: EdgeIndex;
  readonly target: Point;
  /** 通れない点（他人の宛先：着くと誤配送で止まる） */
  readonly blocked: ReadonlySet<string>;
  /** 各点から宛先までの重み */
  readonly cost: ReadonlyMap<string, number>;
}

function destinationOf(state: GameState, player: PlayerId): Point | undefined {
  return state.servers.find((s) => s.kind === 'destination' && s.player === player)?.node;
}

/** 宛先からの重みを全点について求める（盤面は小さいので単純なダイクストラで足りる） */
function routeMap(state: GameState, edges: EdgeIndex, player: PlayerId, target: Point): RouteMap {
  const blocked = new Set(
    state.servers.filter((s) => s.kind === 'destination' && s.player !== player).map((s) => nodeKey(s.node)),
  );
  const cost = new Map<string, number>([[nodeKey(target), 0]]);
  const queue: { p: Point; c: number }[] = [{ p: target, c: 0 }];
  while (queue.length > 0) {
    queue.sort((x, y) => x.c - y.c);
    const { p, c } = queue.shift()!;
    if (c > (cost.get(nodeKey(p)) ?? Infinity)) continue;
    for (const d of DIRS) {
      const n = step(p, d);
      if (!inBounds(state.config, n) || blocked.has(nodeKey(n))) continue;
      const nc = c + STEP + (edges.has(p, n) ? 0 : MISSING);
      if (nc < (cost.get(nodeKey(n)) ?? Infinity)) {
        cost.set(nodeKey(n), nc);
        queue.push({ p: n, c: nc });
      }
    }
  }
  return { state, edges, target, blocked, cost };
}

/**
 * p から1歩進むのに一番よい方向。同点なら今の向きを優先し、それ以外は rng で選ぶ。
 * 進めない（囲まれている）ときは null。
 */
function bestDir(map: RouteMap, p: Point, heading: Dir, rng: () => number): Dir | null {
  let best: Dir[] = [];
  let bestCost = Infinity;
  for (const d of DIRS) {
    const n = step(p, d);
    if (!inBounds(map.state.config, n) || map.blocked.has(nodeKey(n))) continue;
    const c = (map.cost.get(nodeKey(n)) ?? Infinity) + STEP + (map.edges.has(p, n) ? 0 : MISSING);
    if (c < bestCost) {
      bestCost = c;
      best = [d];
    } else if (c === bestCost) {
      best.push(d);
    }
  }
  if (best.length === 0 || bestCost === Infinity) return null;
  if (best.includes(heading)) return heading;
  return best[Math.floor(rng() * best.length)] ?? best[0]!;
}

/** p から宛先までの予定の道筋（線の列）。先頭が次の1歩 */
function plannedRoute(map: RouteMap, start: Point, heading: Dir, rng: () => number): EdgePair[] {
  const route: EdgePair[] = [];
  let p = start;
  let h = heading;
  for (let i = 0; i < LOOKAHEAD && !samePoint(p, map.target); i++) {
    const d = bestDir(map, p, h, rng);
    if (!d) break;
    const n = step(p, d);
    route.push([p, n]);
    p = n;
    h = d;
  }
  return route;
}

/**
 * ボットの手番の判断。
 * - 宛先への最短の道筋を選び、その1歩目の方向に矢印を向ける。
 * - 道筋のうち、まだ線がない場所に手前から順に線をつなぐ（つなげる本数 = 1 + ためた数）。
 *   本数が余ったら、道筋の手前の重ね塗りしていない線を重ね塗りして、切られても残るようにする。
 * - 1歩目に線があって急がなくてよいときは、saving の確率で何もせずパスし、つなぐ回数をためる。
 * - aggression の確率で、他人が次に通りそうな線を切って邪魔をする。矢印は秘密なので、
 *   相手の道筋は盤面から推測する。このラウンドで手番を終えた相手（直せない）と、宛先に近い相手を優先する。
 * 返す手はいずれも applyAction で有効な手になる。
 */
export function decideBotMove(state: GameState, player: PlayerId, options: BotOptions = {}): BotMove | null {
  const rng = options.rng ?? Math.random;
  const aggression = options.aggression ?? 0.6;
  const saving = options.saving ?? 0.3;
  const packet = state.packets.find((p) => p.player === player);
  const target = destinationOf(state, player);
  if (!packet || !target || packet.status === 'delivered') return null;

  const edges = new EdgeIndex(state.edges);
  const map = routeMap(state, edges, player, target);
  const route = plannedRoute(map, packet.position, packet.heading, rng);
  const first = route[0];
  const aim = first ? dirBetween(first[0], first[1]) : packet.heading;
  const missing = route.filter(([a, b]) => !edges.has(a, b));

  // 次の1歩はもう進めるので、今回は何もせずためておく
  const canSave = (state.savedAdds[player] ?? 0) < state.config.maxSavedAdds;
  if (first && edges.has(first[0], first[1]) && canSave && rng() < saving) return { aim, adds: [], removes: [] };

  const limit = addLimit(state, player);
  const thin = new Set(state.edges.filter((e) => layersOf(e) === 1).map((e) => edgeKey(e.a, e.b)));
  const reinforce = route.filter(([a, b]) => thin.has(edgeKey(a, b)));
  const adds = [...missing, ...reinforce].slice(0, limit);
  const own = new Set(route.map(([a, b]) => edgeKey(a, b)));
  const sabotage = rng() < aggression ? pickSabotage(state, edges, player, own, rng) : null;
  return { aim, adds, removes: sabotage ? [sabotage] : [] };
}

/** 他人が次に通りそうな線のうち、切ると一番効きそうなもの */
function pickSabotage(
  state: GameState,
  edges: EdgeIndex,
  me: PlayerId,
  own: ReadonlySet<string>,
  rng: () => number,
): EdgePair | null {
  const acted = new Set(state.turnOrder.slice(0, state.turnIndex));
  let best: { pair: EdgePair; score: number } | null = null;
  for (const other of state.packets) {
    if (other.player === me || other.status === 'delivered') continue;
    const target = destinationOf(state, other.player);
    if (!target) continue;
    const next = guessNextEdge(state, edges, other, target, rng);
    if (!next || own.has(edgeKey(next[0], next[1]))) continue;
    const map = routeMap(state, edges, other.player, target);
    const remaining = (map.cost.get(nodeKey(other.position)) ?? Infinity) / STEP;
    // 宛先に近いほど、また手番を終えていて直せない相手ほど優先する
    const score = -remaining + (acted.has(other.player) ? 4 : 0) + rng() * 0.5;
    if (!best || score > best.score) best = { pair: next, score };
  }
  return best?.pair ?? null;
}

/** 相手が次の1歩で通りそうな、今ある線（なければ null） */
function guessNextEdge(
  state: GameState,
  edges: EdgeIndex,
  packet: Packet,
  target: Point,
  rng: () => number,
): EdgePair | null {
  const map = routeMap(state, edges, packet.player, target);
  const d = bestDir(map, packet.position, packet.heading, rng);
  if (!d) return null;
  const n = step(packet.position, d);
  return edges.has(packet.position, n) ? [packet.position, n] : null;
}

function dirBetween(a: Point, b: Point): Dir {
  if (b.x > a.x) return 'E';
  if (b.x < a.x) return 'W';
  if (b.y > a.y) return 'S';
  return 'N';
}
