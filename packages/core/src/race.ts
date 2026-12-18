import { edgeKey, inBounds, isAdjacent, nodeKey, samePoint } from './board.js';
import type { EdgePair, PlayerId, Point } from './types.js';

/**
 * 一斉レース：全員が同時に「ルート構築 → ルート決定 → 実行」を繰り返し、
 * 横に長い1本のコースを3区間（経由地点2つ → ゴール）進む。経由地点とゴールは人ごとに違う。
 *
 * - 構築：持ち線（ストック）を使って線をつなぐ。他の人の操作は、構築が終わるまで見えない。
 *   ストックは回復しない。自分の線を回収すると1本戻る。他人の線は消せないが、持ち主が回収することはある。
 *   既にある他人の線・初期線に重ね塗りしておけば、持ち主が回収しても線は残る。
 *   点にトラップを1つ仕掛けられる（回収・移動できる）。仕掛けた本人にしか見えず、
 *   ほかの人が踏むとそのターンはそこで止まる。踏まれたトラップは全員に見えるようになり、その場に残る。
 * - 決定：構築の結果を見て、自分のパケットが通る道を一筆書きで決める。
 * - 実行：全員が決めた道を最後まで同時に進む。自分の経由地点を順に通り、ゴールに着いた順に順位が決まる。
 */

export interface RaceConfig {
  readonly width: number;
  readonly height: number;
  /** 1人が持つ線の本数（盤面に置いている分を含む） */
  readonly stock: number;
  /** このターンの実行が終わった時点で試合終了 */
  readonly maxTurns: number;
  /** 1回の実行で進める歩数の上限（道の長さの上限） */
  readonly maxRouteSteps: number;
}

export const RACE_DEFAULTS: Omit<RaceConfig, 'width' | 'height'> = {
  stock: 6,
  maxTurns: 15,
  maxRouteSteps: 40,
};

/**
 * 線。layers は重なり（古い順）で、それぞれ塗った人（初期線は null）。
 * 最後に塗った人の色で表示する。
 */
export interface RaceEdge {
  readonly a: Point;
  readonly b: Point;
  readonly layers: readonly (PlayerId | null)[];
}

export interface RacePacket {
  readonly player: PlayerId;
  readonly position: Point;
  /** 次に通る自分の経由地点の番号（checkpoints[player] の添字）。その長さならゴール済み */
  readonly next: number;
}

/** 構築フェーズの下書き。adds は空きならつなぐ、線があれば重ね塗り。removes は自分の線の回収 */
export interface RaceBuild {
  readonly adds: readonly EdgePair[];
  readonly removes: readonly EdgePair[];
  /** トラップ：省略ならそのまま、null なら回収、点ならそこへ仕掛ける（既にあれば移す） */
  readonly trap?: Point | null;
}

/** 点に仕掛けたトラップ（1人1つまで） */
export interface RaceTrap {
  readonly owner: PlayerId;
  readonly at: Point;
  /** 踏まれて全員に見えている */
  readonly revealed: boolean;
}

export interface RaceFinish {
  readonly player: PlayerId;
  readonly turn: number;
  /** 実行の何歩目で着いたか（1始まり） */
  readonly step: number;
}

export type RacePhase = 'build' | 'route' | 'execute' | 'finished';

export interface RaceState {
  readonly config: RaceConfig;
  readonly players: readonly PlayerId[];
  readonly edges: readonly RaceEdge[];
  /** 人ごとの、通る順の経由地点。最後がゴール。全員の分を全員に見せる */
  readonly checkpoints: Readonly<Record<PlayerId, readonly Point[]>>;
  readonly packets: readonly RacePacket[];
  /** 仕掛けられたトラップ（踏まれるまでは本人にしか見せない） */
  readonly traps: readonly RaceTrap[];
  /** 1始まり */
  readonly turn: number;
  readonly phase: RacePhase;
  /** 構築フェーズの下書き（本人以外には見せない） */
  readonly builds: Readonly<Record<PlayerId, RaceBuild>>;
  /** ルート決定フェーズで決めた道（現在地から始まる点列。本人以外には実行まで見せない） */
  readonly routes: Readonly<Record<PlayerId, readonly Point[]>>;
  readonly finishes: readonly RaceFinish[];
  /** phase === 'finished' のときのみ。同順位は同じ配列に入る */
  readonly ranking: readonly (readonly PlayerId[])[] | null;
}

export type RaceError =
  | 'wrong_phase'
  | 'unknown_player'
  /** ゴールした人はもう操作しない */
  | 'already_finished'
  | 'out_of_bounds'
  | 'not_adjacent'
  | 'edge_not_found'
  | 'same_edge_twice'
  /** 回収できるのは自分の線だけ */
  | 'not_own'
  /** 自分の線に重ね塗りはできない */
  | 'already_own'
  /** 回収するトラップがない */
  | 'no_trap'
  /** ストックが足りない */
  | 'no_stock'
  /** 道が現在地から始まっていない・線のない所を通る・長すぎる */
  | 'bad_route';

export type RaceResult =
  | { readonly ok: true; readonly state: RaceState }
  | { readonly ok: false; readonly error: RaceError };

export interface RaceMove {
  readonly player: PlayerId;
  readonly from: Point;
  readonly to: Point;
  /** この1歩で経由地点に着いたら、その番号 */
  readonly checkpoint: number | null;
  /** この1歩でゴールした */
  readonly finished: boolean;
  /** この1歩で踏んだトラップの持ち主（踏んだらそこで止まる） */
  readonly trapped: PlayerId | null;
}

export interface RaceFrame {
  /** 1始まり */
  readonly step: number;
  readonly moves: readonly RaceMove[];
}

export const EMPTY_BUILD: RaceBuild = { adds: [], removes: [] };

// ---------- 作成 ----------

export interface RaceSetup {
  readonly config?: Partial<RaceConfig> & Pick<RaceConfig, 'width' | 'height'>;
  readonly players: readonly { readonly id: PlayerId; readonly start: Point; readonly checkpoints: readonly Point[] }[];
  readonly initialEdges?: readonly EdgePair[];
}

export function createRace(setup: RaceSetup): RaceState {
  const config: RaceConfig = { ...RACE_DEFAULTS, width: 25, height: 5, ...setup.config };
  for (const player of setup.players) if (player.checkpoints.length === 0) throw new Error('race needs a goal');
  for (const p of setup.players.flatMap((s) => [s.start, ...s.checkpoints])) {
    if (!inBounds(config, p)) throw new Error(`out of bounds: ${nodeKey(p)}`);
  }
  const edges = (setup.initialEdges ?? []).map(([a, b]) => {
    if (!isAdjacent(a, b) || !inBounds(config, a) || !inBounds(config, b)) throw new Error('bad initial edge');
    return { a, b, layers: [null] };
  });
  const ids = setup.players.map((p) => p.id);
  return {
    config,
    players: ids,
    edges,
    checkpoints: Object.fromEntries(setup.players.map((p) => [p.id, p.checkpoints])),
    packets: setup.players.map((p) => ({ player: p.id, position: p.start, next: 0 })),
    traps: [],
    turn: 1,
    phase: 'build',
    builds: {},
    routes: {},
    finishes: [],
    ranking: null,
  };
}

/** コースの種類。ふつう（5行）とひろい（6行） */
export type RaceCourseId = 'normal' | 'wide';
export const RACE_COURSE_IDS: readonly RaceCourseId[] = ['normal', 'wide'];

export interface RaceCourse {
  readonly id: RaceCourseId;
  /** 画面に出す名前 */
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** 区間の境目（経由地点のある列）。最後がゴールの列 */
  readonly sectionXs: readonly number[];
  /** 席ごとの行：[スタート, 地点1, 地点2, ゴール] */
  readonly rows: readonly (readonly number[])[];
  readonly initialEdges: () => EdgePair[];
}

function h(y: number, x1: number, x2: number): EdgePair[] {
  const out: EdgePair[] = [];
  for (let x = x1; x < x2; x++) out.push([{ x, y }, { x: x + 1, y }]);
  return out;
}
function v(x: number, y1: number, y2: number): EdgePair[] {
  const out: EdgePair[] = [];
  for (let y = y1; y < y2; y++) out.push([{ x, y }, { x, y: y + 1 }]);
  return out;
}

/**
 * 標準コース：9列ずつの3区間が経由地点でつながる横長のコース。
 * - スタート：左端。経由地点：区間の境目の列（x = 8, 16）と、ゴール（x = 24）。
 * - 人ごとに行が違い、上の人は下寄りへ、下の人は上寄りへと、区間ごとに行を入れ替えて道筋を交差させる。
 *   どの席も各区間の距離が等しい。
 * - 初期線：各区間に短い線を少しだけ置く。ほとんどの道は自分たちで作る。
 */
export const RACE_COURSES: Readonly<Record<RaceCourseId, RaceCourse>> = {
  // 5行：中央の行を除く4行から出発。各区間 左右8 + 上下3（合計 33）
  normal: {
    id: 'normal',
    name: 'ふつう',
    width: 25,
    height: 5,
    sectionXs: [8, 16, 24],
    rows: [
      [0, 3, 0, 3],
      [4, 1, 4, 1],
      [1, 4, 1, 4],
      [3, 0, 3, 0],
    ],
    initialEdges: () => [
      // 第1区間（x 0〜8）：第1地点の手前の横線と、上下の端の行から降りる短い縦線
      ...h(2, 4, 6), ...v(4, 0, 1), ...v(4, 3, 4),
      // 第2区間（x 8〜16）
      ...v(10, 2, 3), ...h(0, 11, 13), ...h(4, 11, 13), ...h(1, 13, 14),
      // 第3区間（x 16〜24）
      ...v(21, 1, 2), ...h(3, 19, 21),
    ],
  },
  // 6行：中央の2行は誰の地点もない抜け道。各区間 左右8 + 上下3（合計 33、ふつうと同じ）
  wide: {
    id: 'wide',
    name: 'ひろい',
    width: 25,
    height: 6,
    sectionXs: [8, 16, 24],
    rows: [[0, 3, 0, 3], [5, 2, 5, 2], [1, 4, 1, 4], [4, 1, 4, 1]],
    initialEdges: () => [
      ...h(2, 4, 6), ...h(3, 4, 6), ...v(4, 0, 1), ...v(4, 4, 5),
      ...v(10, 2, 3), ...h(0, 11, 13), ...h(5, 11, 13), ...h(1, 13, 14), ...h(4, 13, 14),
      ...v(21, 1, 2), ...v(21, 3, 4), ...h(3, 19, 21), ...h(2, 19, 21),
    ],
  },
};

/** 2〜4人用の標準レースを作る。席は配列の順に割り当てる */
export function createStandardRace(
  playerIds: readonly PlayerId[],
  courseId: RaceCourseId = 'normal',
  config?: Partial<Omit<RaceConfig, 'width' | 'height'>>,
): RaceState {
  const course = RACE_COURSES[courseId];
  if (playerIds.length < 1 || playerIds.length > course.rows.length) {
    throw new Error(`standard race supports 1-${course.rows.length} players`);
  }
  return createRace({
    config: { ...config, width: course.width, height: course.height },
    players: playerIds.map((id, i) => {
      const rows = course.rows[i]!;
      return {
        id,
        start: { x: 0, y: rows[0]! },
        checkpoints: course.sectionXs.map((x, k) => ({ x, y: rows[k + 1]! })),
      };
    }),
    initialEdges: course.initialEdges(),
  });
}

/** コースの大きさ（行数）から種類を求める */
export const raceCourseOf = (config: Pick<RaceConfig, 'height'>): RaceCourse =>
  config.height === RACE_COURSES.wide.height ? RACE_COURSES.wide : RACE_COURSES.normal;

// ---------- 参照 ----------

/** 線を最後に塗った人（初期線のままなら null） */
export const raceOwner = (e: RaceEdge): PlayerId | null => e.layers.at(-1) ?? null;

/** その人の経由地点（最後がゴール） */
export const checkpointsOf = (state: RaceState, player: PlayerId): readonly Point[] => state.checkpoints[player] ?? [];

export const isFinished = (p: RacePacket, state: RaceState): boolean => p.next >= checkpointsOf(state, p.player).length;

export function packetOf(state: RaceState, player: PlayerId): RacePacket | undefined {
  return state.packets.find((p) => p.player === player);
}

export function findRaceEdge(edges: readonly RaceEdge[], a: Point, b: Point): RaceEdge | undefined {
  const key = edgeKey(a, b);
  return edges.find((e) => edgeKey(e.a, e.b) === key);
}

/** 盤面に置いている自分の線（重ね塗りは1重ごとに数える） */
export function placedCount(edges: readonly RaceEdge[], player: PlayerId): number {
  let n = 0;
  for (const e of edges) for (const l of e.layers) if (l === player) n++;
  return n;
}

/** 手元に残っているストック（下書きは含まない） */
export function raceStock(state: RaceState, player: PlayerId): number {
  return state.config.stock - placedCount(state.edges, player);
}

/** 自分の線が重なっている線か（回収できる） */
export const hasOwnLayer = (e: RaceEdge, player: PlayerId): boolean => e.layers.includes(player);

/** 盤面にある自分の線（重なりの下にあるものも含む） */
export function ownEdges(edges: readonly RaceEdge[], player: PlayerId): RaceEdge[] {
  return edges.filter((e) => hasOwnLayer(e, player));
}

/** 下書きを反映した後の手元のストック。つなぐ（重ね塗り）は1本ずつ使い、回収すると1本戻る */
export function stockAfter(state: RaceState, player: PlayerId, build: RaceBuild): number {
  return raceStock(state, player) - build.adds.length + build.removes.length;
}

/** その人が仕掛けているトラップ */
export function trapOf(state: Pick<RaceState, 'traps'>, player: PlayerId): RaceTrap | undefined {
  return state.traps.find((t) => t.owner === player);
}

/** その人に見えているトラップ：自分のものと、踏まれて明らかになったもの */
export function knownTraps(state: Pick<RaceState, 'traps'>, viewer: PlayerId | null): RaceTrap[] {
  return state.traps.filter((t) => t.owner === viewer || t.revealed);
}

// ---------- 構築フェーズ ----------

export function checkBuild(state: RaceState, player: PlayerId, build: RaceBuild): RaceError | null {
  if (state.phase !== 'build') return 'wrong_phase';
  const packet = packetOf(state, player);
  if (!packet) return 'unknown_player';
  if (isFinished(packet, state)) return 'already_finished';
  const seen = new Set<string>();
  for (const [a, b] of [...build.adds, ...build.removes]) {
    if (!inBounds(state.config, a) || !inBounds(state.config, b)) return 'out_of_bounds';
    if (!isAdjacent(a, b)) return 'not_adjacent';
    const key = edgeKey(a, b);
    if (seen.has(key)) return 'same_edge_twice';
    seen.add(key);
  }
  for (const [a, b] of build.removes) {
    const e = findRaceEdge(state.edges, a, b);
    if (!e) return 'edge_not_found';
    if (!hasOwnLayer(e, player)) return 'not_own';
  }
  for (const [a, b] of build.adds) {
    const e = findRaceEdge(state.edges, a, b);
    if (e && hasOwnLayer(e, player)) return 'already_own';
  }
  if (build.trap === null && !trapOf(state, player)) return 'no_trap';
  if (build.trap && !inBounds(state.config, build.trap)) return 'out_of_bounds';
  // 途中でストックが0未満にならない順（回収してから使う）で数えれば、合計だけ見ればよい
  if (stockAfter(state, player, build) < 0) return 'no_stock';
  return null;
}

/** 構築の下書きを丸ごと置き換える */
export function setBuild(state: RaceState, player: PlayerId, build: RaceBuild): RaceResult {
  const error = checkBuild(state, player, build);
  if (error) return { ok: false, error };
  return { ok: true, state: { ...state, builds: { ...state.builds, [player]: build } } };
}

/**
 * 全員の構築を同時に盤面へ反映し、ルート決定フェーズへ進む。
 * 1. つなぐ（重ね塗り）をすべて反映する。
 * 2. 回収を反映する（自分の1重を外す。ほかの人の重ね塗りが残っていれば線は残る）。
 * 3. トラップを仕掛ける・移す・回収する。仕掛け直したトラップは、また本人にしか見えなくなる。
 */
export function resolveBuilds(state: RaceState): RaceState {
  if (state.phase !== 'build') return state;
  const layers = new Map<string, { a: Point; b: Point; layers: (PlayerId | null)[] }>();
  for (const e of state.edges) layers.set(edgeKey(e.a, e.b), { a: e.a, b: e.b, layers: [...e.layers] });

  const builds = state.players.map((p) => [p, state.builds[p] ?? EMPTY_BUILD] as const);
  for (const [player, build] of builds) {
    for (const [a, b] of build.adds) {
      const key = edgeKey(a, b);
      const cur = layers.get(key);
      if (cur) cur.layers.push(player);
      else layers.set(key, { a, b, layers: [player] });
    }
  }
  for (const [player, build] of builds) {
    for (const [a, b] of build.removes) {
      const cur = layers.get(edgeKey(a, b));
      const i = cur ? cur.layers.lastIndexOf(player) : -1;
      if (i >= 0) cur!.layers.splice(i, 1);
    }
  }
  const edges = [...layers.values()].filter((e) => e.layers.length > 0);
  let traps = state.traps;
  for (const [player, build] of builds) {
    if (build.trap === undefined) continue;
    traps = traps.filter((t) => t.owner !== player);
    if (build.trap) traps = [...traps, { owner: player, at: build.trap, revealed: false }];
  }
  return { ...state, edges, traps, builds: {}, routes: {}, phase: 'route' };
}

// ---------- ルート決定フェーズ ----------

/** 道（現在地から始まる点列）が今の盤面で通れるか */
export function checkRoute(state: RaceState, player: PlayerId, route: readonly Point[]): RaceError | null {
  if (state.phase !== 'route') return 'wrong_phase';
  const packet = packetOf(state, player);
  if (!packet) return 'unknown_player';
  if (isFinished(packet, state)) return 'already_finished';
  if (route.length === 0 || !samePoint(route[0]!, packet.position)) return 'bad_route';
  if (route.length - 1 > state.config.maxRouteSteps) return 'bad_route';
  const keys = new Set(state.edges.map((e) => edgeKey(e.a, e.b)));
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!;
    const b = route[i]!;
    if (!isAdjacent(a, b) || !keys.has(edgeKey(a, b))) return 'bad_route';
  }
  return null;
}

export function setRoute(state: RaceState, player: PlayerId, route: readonly Point[]): RaceResult {
  const error = checkRoute(state, player, route);
  if (error) return { ok: false, error };
  return { ok: true, state: { ...state, routes: { ...state.routes, [player]: route } } };
}

/** ルート決定を締め切って実行フェーズへ */
export function closeRoutes(state: RaceState): RaceState {
  return state.phase === 'route' ? { ...state, phase: 'execute' } : state;
}

// ---------- 実行フェーズ ----------

/**
 * 全員が決めた道を最後まで同時に進む（パケット同士はぶつからない）。
 * 自分の次の経由地点に着いたら番号が進み（ほかの人の地点は素通り）、ゴールに着いたらそこで止まる。
 * ほかの人のトラップを踏んだら、そのターンはそこで止まり、トラップは全員に見えるようになる（その場に残る）。
 * 最大ターンに達したか全員ゴールしたら試合終了、そうでなければ次のターンの構築へ。
 */
export function executeRace(state: RaceState): { state: RaceState; frames: RaceFrame[] } {
  if (state.phase !== 'execute') return { state, frames: [] };
  const sprung = new Set<PlayerId>();
  const runs = state.packets.map((packet) => {
    const moves: RaceMove[] = [];
    const course = checkpointsOf(state, packet.player);
    const goal = course.length;
    let { position, next } = packet;
    const route = next >= goal ? [] : (state.routes[packet.player] ?? []);
    for (let i = 1; i < route.length && next < goal; i++) {
      const to = route[i]!;
      let checkpoint: number | null = null;
      if (samePoint(to, course[next]!)) {
        checkpoint = next;
        next += 1;
      }
      const trap = state.traps.find((t) => t.owner !== packet.player && samePoint(t.at, to));
      moves.push({ player: packet.player, from: position, to, checkpoint, finished: next >= goal, trapped: trap?.owner ?? null });
      position = to;
      if (trap) {
        sprung.add(trap.owner);
        break;
      }
    }
    return { moves, packet: { ...packet, position, next } };
  });

  const frames: RaceFrame[] = [];
  const longest = Math.max(0, ...runs.map((r) => r.moves.length));
  for (let i = 0; i < longest; i++) {
    frames.push({ step: i + 1, moves: runs.flatMap((r) => (r.moves[i] ? [r.moves[i]!] : [])) });
  }

  const finishes = [...state.finishes];
  for (const r of runs) {
    const idx = r.moves.findIndex((m) => m.finished);
    if (idx >= 0) finishes.push({ player: r.packet.player, turn: state.turn, step: idx + 1 });
  }
  const packets = runs.map((r) => r.packet);
  const traps = state.traps.map((t) => (sprung.has(t.owner) && !t.revealed ? { ...t, revealed: true } : t));
  const after: RaceState = { ...state, packets, finishes, traps, routes: {} };
  const over = state.turn >= state.config.maxTurns || packets.every((p) => isFinished(p, after));
  const next: RaceState = over
    ? { ...after, phase: 'finished', ranking: raceRanking(after) }
    : { ...after, phase: 'build', turn: state.turn + 1 };
  return { state: next, frames };
}

/**
 * 順位：ゴールした人は着いた順（ターン → 歩数）。
 * ゴールしていない人はその後ろに、通った経由地点が多い順 → 次の地点までの近さ（縦横の距離）の順。
 */
export function raceRanking(state: RaceState): PlayerId[][] {
  const score = (p: RacePacket): [number, number, number] => {
    const f = state.finishes.find((x) => x.player === p.player);
    if (f) return [0, f.turn, f.step];
    const target = checkpointsOf(state, p.player)[p.next]!;
    const dist = Math.abs(target.x - p.position.x) + Math.abs(target.y - p.position.y);
    return [1, -p.next, dist];
  };
  const scored = state.packets.map((p) => ({ id: p.player, s: score(p) }));
  scored.sort((x, y) => x.s[0] - y.s[0] || x.s[1] - y.s[1] || x.s[2] - y.s[2]);
  const groups: PlayerId[][] = [];
  let prev: [number, number, number] | null = null;
  for (const { id, s } of scored) {
    if (prev && prev[0] === s[0] && prev[1] === s[1] && prev[2] === s[2]) groups.at(-1)!.push(id);
    else groups.push([id]);
    prev = s;
  }
  return groups;
}

/** 下書きを反映した盤面（本人の画面用。他人の下書きは含めない） */
export function edgesWithBuild(state: RaceState, player: PlayerId, build: RaceBuild): RaceEdge[] {
  const draft: RaceState = { ...state, phase: 'build', builds: { [player]: build } };
  return resolveBuilds({ ...draft, players: [player] }).edges as RaceEdge[];
}

// ---------- 見せ方（オンライン対戦の配信・CPU対戦の表示で共通） ----------

/**
 * viewer に見せてよい部分だけにした状態：構築の下書きは本人の分だけ、トラップは本人のものと見つかったものだけ。
 * 道は allRoutes なら全員分（実行中）、そうでなければ本人の分だけ。
 */
export function raceViewFor(state: RaceState, viewer: PlayerId | null, allRoutes = false): RaceState {
  const own = <T>(rec: Readonly<Record<PlayerId, T>>): Record<PlayerId, T> =>
    viewer !== null && rec[viewer] !== undefined ? { [viewer]: rec[viewer] } : {};
  return {
    ...state,
    builds: own(state.builds),
    routes: allRoutes ? state.routes : own(state.routes),
    traps: knownTraps(state, viewer),
  };
}

/** 構築の反映で、player が見込んでいた線（盤面＋自分の下書き）のうち、ほかの人の回収で消えたもの */
export function lostEdges(before: RaceState, after: RaceState, player: PlayerId): EdgePair[] {
  const expected = edgesWithBuild(before, player, before.builds[player] ?? EMPTY_BUILD);
  return expected.filter((e) => !findRaceEdge(after.edges, e.a, e.b)).map((e): EdgePair => [e.a, e.b]);
}

/**
 * 実行の途中までに踏まれたトラップを見えるようにしたトラップの一覧。
 * 見えていなかった（traps にない）トラップも、踏まれた点に加える。
 */
export function trapsAfterMoves(traps: readonly RaceTrap[], moves: readonly RaceMove[]): RaceTrap[] {
  const out = [...traps];
  for (const m of moves) {
    if (!m.trapped) continue;
    const i = out.findIndex((t) => t.owner === m.trapped);
    if (i >= 0) out[i] = { ...out[i]!, revealed: true };
    else out.push({ owner: m.trapped, at: m.to, revealed: true });
  }
  return out;
}
