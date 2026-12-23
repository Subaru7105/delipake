import { edgeKey, inBounds, isAdjacent, nodeKey, samePoint } from './board.js';
import type { EdgePair, PlayerId, Point } from './types.js';

/**
 * 一斉レース：全員が同時に「ルート構築 → ルート決定 → 実行」を繰り返し、
 * 横に長い1本のコースを3区間（経由地点2つ → ゴール）進む。経由地点とゴールは人ごとに違う。
 *
 * - 構築：持ち線（ストック）を使って線をつなぐ。他の人の操作は、構築が終わるまで見えない。
 *   つなげるのは線のない所だけ（重ね塗りはない）。つないだ線は誰でも通れる。
 *   全員の線は、そのターンの実行が終わると自動ですべて回収され、次の構築ではストックが満タンに戻る
 *   （初期線とウイルスの線は残る）。前のターンと同じ所を通りたければ、もう一度つなぐ。
 *   点にトラップを1つ仕掛けられる（回収・移動できる）。仕掛けた本人にしか見えず、
 *   ほかの人が踏むとそのターンはそこで止まり、全員に見えるようになる。
 *   トラップも線と同じく、そのターンの実行が終わると自動で回収される（次のターンは、また置き直す）。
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
  maxTurns: 12,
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
  /** VPN の線：このターンだけ、その人しか通れない（ほかの人もウイルスも通れない）。ターンの終わりに外れる */
  readonly vpn?: PlayerId;
}

export interface RacePacket {
  readonly player: PlayerId;
  readonly position: Point;
  /** 次に通る自分の経由地点の番号（checkpoints[player] の添字）。その長さならゴール済み */
  readonly next: number;
}

/**
 * 構築フェーズの下書き。adds は線のない所につなぐ。
 * （線は毎ターン自動で回収されるので、手で回収する操作はない）
 */
export interface RaceBuild {
  readonly adds: readonly EdgePair[];
  /** トラップ：省略ならそのまま、null なら回収、点ならそこへ仕掛ける（既にあれば移す） */
  readonly trap?: Point | null;
  /**
   * VPN を使う（アイテムに VPN を選んだ人が、1試合1回）。あれば、このターンにつなぐ線（adds）はすべて VPN の線になり、
   * ここに挙げた初期線（だれも塗っていない線）も VPN の線にする。ウイルスの線は VPN にできない
   */
  readonly vpn?: readonly EdgePair[];
}

/**
 * 試合の前に1人1つ選ぶアイテム。
 * - trap：検問（毎ターン1つ仕掛けられる）。
 * - signature：電子署名。この試合では検問を置けない代わりに、ほかの人の検問を1回だけ素通りできる
 *   （素通りしたターンは、道の最後の SIGNATURE_SHORTEN 歩を進めない）。持っているかどうかは全員に見せる
 */
export type RaceItem = 'trap' | 'signature' | 'vpn';

/** VPN にできる初期線の本数の上限（つなぐ線は手持ちの本数まで） */
export const VPN_MAX_CLAIMS = 6;

/** 電子署名で検問を素通りしたターンに、道の最後から進めなくなる歩数（バランスの試算で決めた） */
export const SIGNATURE_SHORTEN = 1;

/** 点に仕掛けたトラップ（1人1つまで） */
export interface RaceTrap {
  readonly owner: PlayerId;
  readonly at: Point;
  /** 踏まれて全員に見えている */
  readonly revealed: boolean;
}

/**
 * ウイルス（マルウェア）。最初から目覚めていて、眠らない。
 * 構築の締め切りごとに、いる点から回線を2本まで勝手につなぎ（ウイルスの線）、実行中に回線の上をランダムに動く。
 * 荷物にぶつかると、その荷物は最後に通った中継局（なければスタート）へ戻される（再送）。ぶつけたウイルスは1ターン休む。
 * 中継局・宛先は安全地帯で、ウイルスは入らず、線もつながない。
 */
export type RaceVirusState = 'active' | 'resting';

export interface RaceVirus {
  readonly id: number;
  readonly at: Point;
  /** 直前にいた点（引き返しにくくする） */
  readonly prev: Point | null;
  readonly state: RaceVirusState;
  /** 休み（resting）を続ける最後のターン */
  readonly restUntil: number;
}

/** ウイルスが1回の実行で動く歩数の上限 */
export const VIRUS_STEPS = 3;

/** ウイルスが構築の締め切りごとに張る回線の本数の上限（いる点から線のない隣へ。空きが足りなければ張れるだけ） */
export const VIRUS_LINES = 2;

/** ウイルスがつないだ線の持ち主（layers に入る）。誰でも通れるが、誰も回収できない（初期線と同じく残る） */
export const VIRUS_LAYER: PlayerId = '#virus';

/** ウイルスがつないだだけの線か（同じ所にプレイヤーの線が重なっていない） */
export const isVirusLine = (e: Pick<RaceEdge, 'layers'>): boolean => e.layers.every((l) => l === VIRUS_LAYER);

export interface RaceVirusMove {
  readonly id: number;
  readonly from: Point;
  readonly to: Point;
  /** この1歩でぶつかった荷物の持ち主 */
  readonly hits: readonly PlayerId[];
  /** この1歩でぶつかったが、盾で防いだ荷物の持ち主（再送されず、そのターンはそこで止まる） */
  readonly shielded?: readonly PlayerId[];
  /** 盾にはじかれた点（ぶつかった点）。ウイルスはそこから to（1つ前に通った点）へ戻され、そのターンはもう動かない */
  readonly bounce?: Point;
  /** この1歩で踏んだ検問（トラップ）の持ち主。踏んだらそのターンはそこで止まる */
  readonly trapped?: PlayerId;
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
  /** ウイルス（全員に見せる） */
  readonly viruses: readonly RaceVirus[];
  /** 人ごとのスタート（再送で戻る先） */
  readonly starts: Readonly<Record<PlayerId, Point>>;
  /** ウイルスの動きを決める乱数の状態。サーバーだけが持ち、配信では HIDDEN_SEED にする（raceViewFor） */
  readonly seed: number;
  /** 1始まり */
  readonly turn: number;
  readonly phase: RacePhase;
  /** 構築フェーズの下書き（本人以外には見せない） */
  readonly builds: Readonly<Record<PlayerId, RaceBuild>>;
  /** ルート決定フェーズで決めた道（現在地から始まる点列。本人以外には実行まで見せない） */
  readonly routes: Readonly<Record<PlayerId, readonly Point[]>>;
  /**
   * 前のターンの実行で、それぞれが実際に通った道（出発点から止まった点まで。動かなかった人は入らない）。
   * 実行で全員に見えた道なので、全員に見せる。相手の次の動きを読む手がかりにする
   */
  readonly lastRoutes: Readonly<Record<PlayerId, readonly Point[]>>;
  readonly finishes: readonly RaceFinish[];
  /**
   * 盾を持っている人（全員に見せる）。ほかの人の検問に引っかかるともらえる（1つまで。使うまで持ち越す）。
   * 盾を持ってウイルスにぶつかると、盾が消えて再送されない（そのターンはそこで止まり、ウイルスは1つ前に通った点へはじかれる）
   */
  readonly shields: readonly PlayerId[];
  /** アイテムに電子署名を選んだ人（この試合では検問を置けない。全員に見せる）。古い途中経過にはないことがある */
  readonly signers?: readonly PlayerId[];
  /** まだ使っていない電子署名を持っている人（全員に見せる。1試合1回） */
  readonly signatures?: readonly PlayerId[];
  /** アイテムに VPN を選んだ人（この試合では検問を置けない。全員に見せる） */
  readonly vpnUsers?: readonly PlayerId[];
  /** まだ VPN を使っていない人（全員に見せる。1試合1回） */
  readonly vpns?: readonly PlayerId[];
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
  | 'same_edge_twice'
  /** すでに線がある所にはつなげない（重ね塗りはない。そのまま通れる） */
  | 'already_linked'
  /** 回収するトラップがない */
  | 'no_trap'
  /** 経由地点（中継局・ゴール）にはトラップを置けない */
  | 'trap_on_checkpoint'
  /** アイテムに電子署名を選んだので、この試合では検問を置けない */
  | 'trap_not_chosen'
  /** ストックが足りない */
  | 'no_stock'
  /** VPN を選んでいない・もう使った */
  | 'vpn_not_available'
  /** VPN にできない線（ウイルスの線・ない線）か、多すぎる */
  | 'vpn_bad_edge'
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
  /** ウイルスにぶつかって、最後に通った中継局（なければスタート）へ戻る1歩 */
  readonly resend?: true;
  /** この1歩で、電子署名を使って素通りした検問の持ち主（止まらない。検問は全員に見えるようになる） */
  readonly signed?: PlayerId;
  /** 自分の VPN の線の上を進んだ1歩（検問に止められない。特急の演出） */
  readonly vpn?: true;
}

export interface RaceFrame {
  /** 1始まり */
  readonly step: number;
  readonly moves: readonly RaceMove[];
  /** この歩でのウイルスの動き（動いたか、ぶつかったものだけ） */
  readonly viruses?: readonly RaceVirusMove[];
}

export const EMPTY_BUILD: RaceBuild = { adds: [] };

// ---------- 作成 ----------

export interface RaceSetup {
  readonly config?: Partial<RaceConfig> & Pick<RaceConfig, 'width' | 'height'>;
  readonly players: readonly {
    readonly id: PlayerId;
    readonly start: Point;
    readonly checkpoints: readonly Point[];
    /** 選んだアイテム（省略なら検問） */
    readonly item?: RaceItem;
  }[];
  readonly initialEdges?: readonly EdgePair[];
  /** ウイルスの最初の位置（目覚めた状態で置く） */
  readonly viruses?: readonly Point[];
  /** ウイルスの動きの乱数の種 */
  readonly seed?: number;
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
  const signers = setup.players.filter((p) => p.item === 'signature').map((p) => p.id);
  const vpnUsers = setup.players.filter((p) => p.item === 'vpn').map((p) => p.id);
  return {
    config,
    players: ids,
    edges,
    checkpoints: Object.fromEntries(setup.players.map((p) => [p.id, p.checkpoints])),
    packets: setup.players.map((p) => ({ player: p.id, position: p.start, next: 0 })),
    traps: [],
    viruses: (setup.viruses ?? []).map((at, id) => ({ id, at, prev: null, state: 'active' as const, restUntil: 0 })),
    starts: Object.fromEntries(setup.players.map((p) => [p.id, p.start])),
    seed: (setup.seed ?? 1) >>> 0,
    turn: 1,
    phase: 'build',
    builds: {},
    routes: {},
    lastRoutes: {},
    shields: [],
    signers,
    signatures: signers,
    vpnUsers,
    vpns: vpnUsers,
    finishes: [],
    ranking: null,
  };
}

export interface RaceCourse {
  readonly width: number;
  readonly height: number;
  /** 区間の境目（経由地点のある列）。最後がゴールの列 */
  readonly sectionXs: readonly number[];
  /** 席ごとの行：[スタート, 地点1, 地点2, ゴール] */
  readonly rows: readonly (readonly number[])[];
  readonly initialEdges: () => EdgePair[];
  /** ウイルスの最初の位置。中継局・宛先・スタートとその隣、初期線の端には置かない */
  readonly viruses: readonly Point[];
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
 * 標準コース（6行）：9列ずつの3区間が経由地点でつながる横長のコース。
 * - スタート：左端。経由地点：区間の境目の列（x = 8, 16）と、ゴール（x = 24）。
 * - 経由地点の行は試合ごとにランダム（randomRows）。rows は見つからないときの決まった並び。
 * - まん中の2行（y = 2, 3）は、決まった並びでは誰の地点もない抜け道。
 * - 初期線：各区間に短い線を少しだけ置く。ほとんどの道は自分たちで作る。
 */
export const STANDARD_COURSE: RaceCourse = {
  width: 25,
  height: 6,
  sectionXs: [8, 16, 24],
  rows: [[0, 3, 0, 3], [5, 2, 5, 2], [1, 4, 1, 4], [4, 1, 4, 1]],
  initialEdges: () => [
    // 第1区間（x 0〜8）：第1地点の手前の横線と、上下の端の行から降りる短い縦線
    ...h(2, 4, 6), ...h(3, 4, 6), ...v(4, 0, 1), ...v(4, 4, 5),
    // 第2区間（x 8〜16）
    ...v(10, 2, 3), ...h(0, 11, 13), ...h(5, 11, 13), ...h(1, 13, 14), ...h(4, 13, 14),
    // 第3区間（x 16〜24）
    ...v(21, 1, 2), ...v(21, 3, 4), ...h(3, 19, 21), ...h(2, 19, 21),
  ],
  // 第1区間はなし、第2区間に1体、第3区間に2体（まん中の抜け道 y = 2, 3 の近く。ボット4人の試算で選んだ）
  viruses: [{ x: 14, y: 2 }, { x: 18, y: 2 }, { x: 22, y: 3 }],
};

/** 2〜4人用の標準レースを作る。席は配列の順に割り当てる。items は人ごとのアイテム（省略した人は検問） */
export function createStandardRace(
  playerIds: readonly PlayerId[],
  config?: Partial<Omit<RaceConfig, 'width' | 'height'>>,
  seed = 1,
  items: Readonly<Record<PlayerId, RaceItem>> = {},
): RaceState {
  const course = STANDARD_COURSE;
  if (playerIds.length < 1 || playerIds.length > course.rows.length) {
    throw new Error(`standard race supports 1-${course.rows.length} players`);
  }
  const layout = randomRows(course, playerIds.length, seed >>> 0);
  return createRace({
    config: { ...config, width: course.width, height: course.height },
    players: playerIds.map((id, i) => {
      const rows = layout.rows[i]!;
      return {
        id,
        start: { x: 0, y: rows[0]! },
        checkpoints: course.sectionXs.map((x, k) => ({ x, y: rows[k + 1]! })),
        ...(items[id] ? { item: items[id] } : {}),
      };
    }),
    initialEdges: course.initialEdges(),
    viruses: course.viruses,
    seed: layout.seed,
  });
}

/** 中継局・宛先までの縦の移動の合計（全員同じにする）の範囲 */
const ROW_TOTAL_MIN = 5;
const ROW_TOTAL_MAX = 9;

/**
 * 中継局・宛先の行を、試合ごとにランダムに決める（列とスタートの行はコースのまま）。
 * 同じ列では人ごとに違う行にし、全員の縦の移動の合計が等しく（5〜9）なる並びだけを選ぶので、
 * どの席も道のりの長さは同じ。見つからなければコースの決まった並びを使う。
 */
function randomRows(course: RaceCourse, players: number, seed: number): { rows: number[][]; seed: number } {
  let state = seed;
  const rand = () => {
    const [value, next] = nextRandom(state);
    state = next;
    return value;
  };
  const starts = course.rows.slice(0, players).map((r) => r[0]!);
  const all = Array.from({ length: course.height }, (_, y) => y);
  for (let attempt = 0; attempt < 20_000; attempt++) {
    const columns = course.sectionXs.map(() => {
      const ys = [...all];
      for (let i = ys.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [ys[i], ys[j]] = [ys[j]!, ys[i]!];
      }
      return ys.slice(0, players);
    });
    const rows = starts.map((start, i) => [start, ...columns.map((c) => c[i]!)]);
    const totals = rows.map((r) => r.slice(1).reduce((t, y, k) => t + Math.abs(y - r[k]!), 0));
    const total = totals[0]!;
    if (total >= ROW_TOTAL_MIN && total <= ROW_TOTAL_MAX && totals.every((t) => t === total)) return { rows, seed: state };
  }
  return { rows: course.rows.slice(0, players).map((r) => [...r]), seed: state };
}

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

/** 盤面に置いている自分の線の本数（ルート決定・実行の間だけ。構築の時点では自動回収のあとなので0） */
export function placedCount(edges: readonly RaceEdge[], player: PlayerId): number {
  let n = 0;
  for (const e of edges) for (const l of e.layers) if (l === player) n++;
  return n;
}

/** 手元に残っているストック（下書きは含まない） */
export function raceStock(state: RaceState, player: PlayerId): number {
  return state.config.stock - placedCount(state.edges, player);
}

/** 自分がつないだ線か（同じターンに2人が同じ所につなぐと、重なりに2人が入る） */
export const hasOwnLayer = (e: RaceEdge, player: PlayerId): boolean => e.layers.includes(player);

/** 下書きを反映した後の手元のストック。つなぐと1本ずつ減る */
export function stockAfter(state: RaceState, player: PlayerId, build: RaceBuild): number {
  return raceStock(state, player) - build.adds.length;
}

/** その人が仕掛けているトラップ */
export function trapOf(state: Pick<RaceState, 'traps'>, player: PlayerId): RaceTrap | undefined {
  return state.traps.find((t) => t.owner === player);
}

/** アイテムに電子署名を選んだ人か（この試合では検問を置けない） */
export function isSigner(state: Pick<RaceState, 'signers'>, player: PlayerId): boolean {
  return (state.signers ?? []).includes(player);
}

/** まだ使っていない電子署名を持っているか */
export function hasSignature(state: Pick<RaceState, 'signatures'>, player: PlayerId): boolean {
  return (state.signatures ?? []).includes(player);
}

/** アイテムに VPN を選んだ人か（この試合では検問を置けない） */
export function isVpnUser(state: Pick<RaceState, 'vpnUsers'>, player: PlayerId): boolean {
  return (state.vpnUsers ?? []).includes(player);
}

/** まだ VPN を使っていないか */
export function hasVpn(state: Pick<RaceState, 'vpns'>, player: PlayerId): boolean {
  return (state.vpns ?? []).includes(player);
}

/** 検問を置けるアイテム（検問）を選んだか */
export function canTrap(state: Pick<RaceState, 'signers' | 'vpnUsers'>, player: PlayerId): boolean {
  return !isSigner(state, player) && !isVpnUser(state, player);
}

/** その人が通れる線（ほかの人の VPN の線を除く） */
export function usableEdges(edges: readonly RaceEdge[], player: PlayerId | null): RaceEdge[] {
  return edges.filter((e) => e.vpn === undefined || e.vpn === player);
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
  for (const [a, b] of build.adds) {
    if (!inBounds(state.config, a) || !inBounds(state.config, b)) return 'out_of_bounds';
    if (!isAdjacent(a, b)) return 'not_adjacent';
    const key = edgeKey(a, b);
    if (seen.has(key)) return 'same_edge_twice';
    seen.add(key);
  }
  for (const [a, b] of build.adds) if (findRaceEdge(state.edges, a, b)) return 'already_linked';
  if (build.trap === null && !trapOf(state, player)) return 'no_trap';
  if (build.trap && !inBounds(state.config, build.trap)) return 'out_of_bounds';
  if (build.trap && !canTrap(state, player)) return 'trap_not_chosen';
  if (build.vpn !== undefined) {
    if (!hasVpn(state, player)) return 'vpn_not_available';
    if (build.vpn.length > VPN_MAX_CLAIMS) return 'vpn_bad_edge';
    const claimed = new Set<string>();
    for (const [a, b] of build.vpn) {
      const e = findRaceEdge(state.edges, a, b);
      const key = edgeKey(a, b);
      if (!e || !e.layers.every((l) => l === null) || claimed.has(key)) return 'vpn_bad_edge';
      claimed.add(key);
    }
  }
  if (build.trap && isCheckpointPoint(state, build.trap)) return 'trap_on_checkpoint';
  if (stockAfter(state, player, build) < 0) return 'no_stock';
  return null;
}

/** 誰かの経由地点（中継局・ゴール）の点か */
export function isCheckpointPoint(state: Pick<RaceState, 'checkpoints'>, p: Point): boolean {
  return Object.values(state.checkpoints).some((cps) => cps.some((q) => samePoint(q, p)));
}

/** 構築の下書きを丸ごと置き換える */
export function setBuild(state: RaceState, player: PlayerId, build: RaceBuild): RaceResult {
  const error = checkBuild(state, player, build);
  if (error) return { ok: false, error };
  return { ok: true, state: { ...state, builds: { ...state.builds, [player]: build } } };
}

/**
 * 全員の構築を同時に盤面へ反映し、ルート決定フェーズへ進む。
 * 1. つなぐをすべて反映する（同じ所に2人がつないだら、2重の線になる）。
 * 2. トラップを仕掛ける・移す・片づける。仕掛けたトラップは本人にしか見えない。
 */
export function resolveBuilds(state: RaceState): RaceState {
  if (state.phase !== 'build') return state;
  const { edges, traps } = applyBuilds(state);
  // 休みが明けたウイルスは、また動き出す
  const viruses = state.viruses.map((v): RaceVirus =>
    v.state === 'resting' && state.turn > v.restUntil ? { ...v, state: 'active' } : v,
  );
  // 動いているウイルスは、いる点から線のない隣へ VIRUS_LINES 本までつなぐ（中継局・宛先へはつながない）
  const blocked = virusBlocked(state);
  const linked = new Set(edges.map((e) => edgeKey(e.a, e.b)));
  let seed = state.seed;
  for (const v of viruses) {
    if (v.state !== 'active') continue;
    for (let n = 0; n < VIRUS_LINES; n++) {
      const options = DIRS4.map((d) => ({ x: v.at.x + d.x, y: v.at.y + d.y })).filter(
        (q) => inBounds(state.config, q) && !blocked.has(nodeKey(q)) && !linked.has(edgeKey(v.at, q)),
      );
      if (options.length === 0) break;
      const [rand, next] = nextRandom(seed);
      seed = next;
      const q = options[Math.floor(rand * options.length)]!;
      linked.add(edgeKey(v.at, q));
      edges.push({ a: v.at, b: q, layers: [VIRUS_LAYER] });
    }
  }
  // VPN を使った人は、もう使えない
  const usedVpn = new Set(state.players.filter((p) => state.builds[p]?.vpn !== undefined && hasVpn(state, p)));
  const vpns = (state.vpns ?? []).filter((p) => !usedVpn.has(p));
  return { ...state, edges, traps, viruses, seed, vpns, builds: {}, routes: {}, phase: 'route' };
}

/** 全員の下書き（つなぐ → トラップ）を盤面に反映した線とトラップ。ウイルスの線は含まない */
function applyBuilds(state: RaceState): { edges: RaceEdge[]; traps: readonly RaceTrap[] } {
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
  // VPN：その人のつなぐ線と、挙げた初期線を、その人だけの線にする（2人が同じ線を VPN にしたら、先の席の人）
  const vpnOf = new Map<string, PlayerId>();
  for (const [player, build] of builds) {
    if (build.vpn === undefined || !hasVpn(state, player)) continue;
    for (const [a, b] of [...build.adds, ...build.vpn]) {
      const key = edgeKey(a, b);
      if (!vpnOf.has(key)) vpnOf.set(key, player);
    }
  }
  const edges = [...layers.entries()].map(([key, e]): RaceEdge => (vpnOf.has(key) ? { ...e, vpn: vpnOf.get(key)! } : e));
  let traps = state.traps;
  for (const [player, build] of builds) {
    if (build.trap === undefined) continue;
    traps = traps.filter((t) => t.owner !== player);
    if (build.trap) traps = [...traps, { owner: player, at: build.trap, revealed: false }];
  }
  return { edges, traps };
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
  // ほかの人の VPN の線は通れない
  const keys = new Set(usableEdges(state.edges, player).map((e) => edgeKey(e.a, e.b)));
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
 * ほかの人のトラップを踏んだら、そのターンはそこで止まり、トラップは全員に見えるようになる。踏んだ人は盾をもらう（1つまで）。
 * 電子署名を持っていたら、1回だけ止まらずに素通りする（盾はもらわない。トラップは全員に見えるようになる）。
 * その代わり、そのターンは道の最後の SIGNATURE_SHORTEN 歩を進めない（素通りした点より手前には戻らない）。
 * ウイルスにぶつかったら最後に通った中継局へ再送。盾を持っていたら、盾が消えて再送されず、そのターンはそこで止まる（ウイルスははじかれる）。
 * 最大ターンに達したか全員ゴールしたら試合終了、そうでなければ全員の線とトラップを自動で回収して（初期線・ウイルスの線は残る）次のターンの構築へ。
 */
export function executeRace(state: RaceState): { state: RaceState; frames: RaceFrame[] } {
  if (state.phase !== 'execute') return { state, frames: [] };
  // 1. 荷物ごとに、道をたどった歩（トラップを踏んだらそこまで。電子署名があれば1回だけ素通り）
  const signatures = new Set<PlayerId>(state.signatures ?? []);
  const vpnEdges = new Map(state.edges.filter((e) => e.vpn !== undefined).map((e) => [edgeKey(e.a, e.b), e.vpn!]));
  const runs = state.packets.map((packet) => {
    const moves: RaceMove[] = [];
    const course = checkpointsOf(state, packet.player);
    const goal = course.length;
    let { position, next } = packet;
    const route = next >= goal ? [] : (state.routes[packet.player] ?? []);
    let limit = route.length;
    for (let i = 1; i < limit && next < goal; i++) {
      const to = route[i]!;
      let checkpoint: number | null = null;
      if (samePoint(to, course[next]!)) {
        checkpoint = next;
        next += 1;
      }
      // 自分の VPN の線の上は、検問に止められない（特急）
      if (vpnEdges.get(edgeKey(position, to)) === packet.player) {
        moves.push({ player: packet.player, from: position, to, checkpoint, finished: next >= goal, trapped: null, vpn: true });
        position = to;
        continue;
      }
      const trap = state.traps.find((t) => t.owner !== packet.player && samePoint(t.at, to));
      if (trap && signatures.has(packet.player)) {
        signatures.delete(packet.player);
        limit = Math.max(i + 1, limit - SIGNATURE_SHORTEN);
        moves.push({ player: packet.player, from: position, to, checkpoint, finished: next >= goal, trapped: null, signed: trap.owner });
        position = to;
        continue;
      }
      moves.push({ player: packet.player, from: position, to, checkpoint, finished: next >= goal, trapped: trap?.owner ?? null });
      position = to;
      if (trap) break;
    }
    return { packet, moves };
  });

  // 2. 1歩ずつ進めながら、ウイルスを動かしてぶつかったか調べる
  const blocked = virusBlocked(state);
  let seed = state.seed;
  const viruses = state.viruses.map((v) => ({ ...v }));
  const positions = new Map(state.packets.map((p) => [p.player, p.position]));
  const done = new Set(state.packets.filter((p) => isFinished(p, state)).map((p) => p.player));
  const hitAt = new Map<PlayerId, number>();
  /** 検問で止まったウイルスと、踏まれた検問の持ち主 */
  const held = new Set<number>();
  const virusSprung = new Set<PlayerId>();
  /** 盾を持っている人と、このターンに盾を使った人（使った実行の間は、もうぶつからない） */
  const shields = new Set<PlayerId>(state.shields ?? []);
  const shieldUsed = new Set<PlayerId>();
  /** 盾で防いで、そこで止まった人と、その歩 */
  const stopAt = new Map<PlayerId, number>();
  const frames: RaceFrame[] = [];
  const longest = Math.max(0, ...runs.map((r) => r.moves.length));
  for (let i = 0; i < longest; i++) {
    const moves: RaceMove[] = [];
    for (const r of runs) {
      const m = hitAt.has(r.packet.player) || stopAt.has(r.packet.player) ? undefined : r.moves[i];
      if (!m) continue;
      moves.push(m);
      positions.set(m.player, m.to);
      if (m.finished) done.add(m.player);
      // ほかの人の検問に引っかかったら、その場から盾を持つ（1つまで）
      if (m.trapped) shields.add(m.player);
    }
    const virusMoves: RaceVirusMove[] = [];
    for (const v of viruses) {
      if (v.state !== 'active') continue;
      const from = v.at;
      let trapped: PlayerId | undefined;
      if (i < VIRUS_STEPS && !held.has(v.id)) {
        // ウイルスは VPN の線を通れない
        const options = linkedPoints(usableEdges(state.edges, null), v.at).filter((q) => !blocked.has(nodeKey(q)));
        const forward = options.filter((q) => !v.prev || !samePoint(q, v.prev));
        const pool = forward.length > 0 ? forward : options;
        if (pool.length > 0) {
          const [rand, nextSeed] = nextRandom(seed);
          seed = nextSeed;
          v.prev = from;
          v.at = pool[Math.floor(rand * pool.length)]!;
          // 検問（誰のものでも）を踏んだら、このターンはそこで止まる
          const trap = state.traps.find((t) => samePoint(t.at, v.at));
          if (trap) {
            trapped = trap.owner;
            held.add(v.id);
            virusSprung.add(trap.owner);
          }
        }
      }
      const hits: PlayerId[] = [];
      const shielded: PlayerId[] = [];
      for (const r of runs) {
        const player = r.packet.player;
        if (done.has(player) || hitAt.has(player) || shieldUsed.has(player)) continue;
        const m = moves.find((x) => x.player === player);
        const crossed = !!m && samePoint(m.from, v.at) && samePoint(m.to, from);
        if (!samePoint(positions.get(player)!, v.at) && !crossed) continue;
        if (shields.has(player)) {
          shields.delete(player);
          shieldUsed.add(player);
          shielded.push(player);
          stopAt.set(player, i);
        } else hits.push(player);
      }
      for (const player of hits) hitAt.set(player, i);
      let bounce: Point | undefined;
      if (hits.length > 0) {
        v.state = 'resting';
        v.restUntil = state.turn + 1;
      } else if (shielded.some((player) => samePoint(positions.get(player)!, v.at))) {
        // 盾にはじかれる：同じ点に重なったままだと次の歩でまたぶつかるので、1つ前に通った点へ戻し、このターンはもう動かない
        const back = !samePoint(from, v.at) ? from : v.prev;
        if (back) {
          bounce = v.at;
          v.prev = v.at;
          v.at = back;
        }
        held.add(v.id);
      } else if (shielded.length > 0) {
        // すれ違いで防いだときは、もう離れているので、このターンはそこで止まるだけ
        held.add(v.id);
      }
      if (!samePoint(from, v.at) || hits.length > 0 || shielded.length > 0) {
        virusMoves.push({
          id: v.id,
          from,
          to: v.at,
          hits,
          ...(shielded.length > 0 ? { shielded } : {}),
          ...(bounce ? { bounce } : {}),
          ...(trapped ? { trapped } : {}),
        });
      }
    }
    frames.push({ step: i + 1, moves, ...(virusMoves.length > 0 ? { viruses: virusMoves } : {}) });
  }

  // 3. ぶつかった荷物は、ぶつかった歩までで止まり、最後に通った中継局（なければスタート）へ戻る
  const resends: RaceMove[] = [];
  const results = runs.map((r) => {
    const player = r.packet.player;
    const hit = hitAt.get(player);
    const stop = hit ?? stopAt.get(player);
    const moves = stop === undefined ? r.moves : r.moves.slice(0, stop + 1);
    let position = moves.at(-1)?.to ?? r.packet.position;
    const next = r.packet.next + moves.filter((m) => m.checkpoint !== null).length;
    if (hit !== undefined) {
      const back = next > 0 ? checkpointsOf(state, player)[next - 1]! : (state.starts[player] ?? r.packet.position);
      if (!samePoint(back, position)) {
        resends.push({ player, from: position, to: back, checkpoint: null, finished: false, trapped: null, resend: true });
      }
      position = back;
    }
    return { moves, packet: { ...r.packet, position, next } };
  });
  if (resends.length > 0) frames.push({ step: frames.length + 1, moves: resends });

  const finishes = [...state.finishes];
  const sprung = new Set<PlayerId>(virusSprung);
  for (const r of results) {
    const idx = r.moves.findIndex((m) => m.finished);
    if (idx >= 0) finishes.push({ player: r.packet.player, turn: state.turn, step: idx + 1 });
    for (const m of r.moves) {
      if (m.trapped) sprung.add(m.trapped);
      if (m.signed) sprung.add(m.signed);
    }
  }
  const packets = results.map((r) => r.packet);
  const traps = state.traps.map((t) => (sprung.has(t.owner) && !t.revealed ? { ...t, revealed: true } : t));
  // 実際に通った道（再送で戻る1歩は含めない）
  const lastRoutes = Object.fromEntries(
    results.filter((r) => r.moves.length > 0).map((r) => [r.packet.player, [r.moves[0]!.from, ...r.moves.map((m) => m.to)]]),
  );
  const after: RaceState = { ...state, packets, finishes, traps, viruses, seed, routes: {}, lastRoutes, shields: state.players.filter((p) => shields.has(p)), signers: state.signers ?? [], signatures: state.players.filter((p) => signatures.has(p)), vpnUsers: state.vpnUsers ?? [], vpns: state.vpns ?? [] };
  const over = state.turn >= state.config.maxTurns || packets.every((p) => isFinished(p, after));
  const next: RaceState = over
    ? { ...after, phase: 'finished', ranking: raceRanking(after) }
    : { ...after, edges: withoutPlayerLines(after.edges), traps: [], phase: 'build', turn: state.turn + 1 };
  return { state: next, frames };
}

/** 全員の線を自動で回収した盤面：初期線（null）とウイルスの線だけを残す */
export function withoutPlayerLines(edges: readonly RaceEdge[]): RaceEdge[] {
  const out: RaceEdge[] = [];
  for (const e of edges) {
    const layers = e.layers.filter((l) => l === null || l === VIRUS_LAYER);
    // VPN はそのターンだけ（初期線に戻す）
    if (layers.length > 0) out.push({ a: e.a, b: e.b, layers });
  }
  return out;
}

// ---------- ウイルス ----------

/** 乱数（mulberry32）：[0, 1) の値と、次の状態 */
function nextRandom(seed: number): [number, number] {
  const t = (seed + 0x6d2b79f5) >>> 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return [((r ^ (r >>> 14)) >>> 0) / 4294967296, t];
}

/** 上下左右 */
const DIRS4: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

/** ウイルスが入れない点（誰かの中継局・宛先） */
function virusBlocked(state: Pick<RaceState, 'checkpoints'>): Set<string> {
  return new Set(Object.values(state.checkpoints).flatMap((cps) => cps.map(nodeKey)));
}

/** 回線でつながった隣の点 */
function linkedPoints(edges: readonly RaceEdge[], p: Point): Point[] {
  const out: Point[] = [];
  for (const e of edges) {
    if (samePoint(e.a, p)) out.push(e.b);
    else if (samePoint(e.b, p)) out.push(e.a);
  }
  return out;
}

/**
 * 目覚めているウイルスから、回線で steps 歩以内に行ける点と、その歩数（危ない範囲の目安）。
 * ウイルスのいる点は 0。中継局・宛先には入らない。
 */
export function virusReach(state: Pick<RaceState, 'edges' | 'viruses' | 'checkpoints'>, steps = VIRUS_STEPS): Map<string, number> {
  const blocked = virusBlocked(state);
  const dist = new Map<string, number>();
  for (const v of state.viruses) {
    if (v.state !== 'active') continue;
    const queue: [Point, number][] = [[v.at, 0]];
    const seen = new Set([nodeKey(v.at)]);
    while (queue.length > 0) {
      const [p, d] = queue.shift()!;
      const key = nodeKey(p);
      if ((dist.get(key) ?? Infinity) > d) dist.set(key, d);
      if (d >= steps) continue;
      for (const q of linkedPoints(usableEdges(state.edges, null), p)) {
        const k = nodeKey(q);
        if (seen.has(k) || blocked.has(k)) continue;
        seen.add(k);
        queue.push([q, d + 1]);
      }
    }
  }
  return dist;
}

/** 実行の再生途中のウイルス */
export function virusesAfterFrames(viruses: readonly RaceVirus[], frames: readonly RaceFrame[], played: number, turn: number): RaceVirus[] {
  const out = new Map(viruses.map((v) => [v.id, v]));
  for (const f of frames.slice(0, played)) {
    for (const m of f.viruses ?? []) {
      const v = out.get(m.id);
      if (!v) continue;
      out.set(m.id, {
        ...v,
        prev: m.bounce ?? (samePoint(m.from, m.to) ? v.prev : m.from),
        at: m.to,
        ...(m.hits.length > 0 ? { state: 'resting' as const, restUntil: turn + 1 } : {}),
      });
    }
  }
  return [...out.values()];
}

/**
 * 実行の途中までの盾：持っている人（検問に引っかかるともらい、ウイルスを防ぐと消える）と、防いだ人。
 * 1歩の中では、荷物が動いて（検問）からウイルスが動く（executeRace と同じ順）。
 */
export function shieldsAfterFrames(
  shields: readonly PlayerId[],
  frames: readonly RaceFrame[],
  played: number,
): { shields: PlayerId[]; shielded: PlayerId[] } {
  const holding = new Set(shields);
  const shielded: PlayerId[] = [];
  for (const f of frames.slice(0, played)) {
    for (const m of f.moves) if (m.trapped) holding.add(m.player);
    for (const v of f.viruses ?? []) {
      for (const player of v.shielded ?? []) {
        holding.delete(player);
        shielded.push(player);
      }
    }
  }
  return { shields: [...holding], shielded };
}

/** 実行の途中までの電子署名：まだ持っている人と、使って素通りした人（とその検問の持ち主） */
export function signaturesAfterFrames(
  signatures: readonly PlayerId[],
  frames: readonly RaceFrame[],
  played: number,
): { signatures: PlayerId[]; signed: { player: PlayerId; owner: PlayerId }[] } {
  const holding = new Set(signatures);
  const signed: { player: PlayerId; owner: PlayerId }[] = [];
  for (const f of frames.slice(0, played)) {
    for (const m of f.moves) {
      if (!m.signed) continue;
      holding.delete(m.player);
      signed.push({ player: m.player, owner: m.signed });
    }
  }
  return { signatures: [...holding], signed };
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

/**
 * 下書きを反映した盤面（本人の画面用。他人の下書きは含めない）。
 * 締め切りでウイルスが張る線は、ほかの人の下書き次第で変わるので含めない。
 */
export function edgesWithBuild(state: RaceState, player: PlayerId, build: RaceBuild): RaceEdge[] {
  return applyBuilds({ ...state, players: [player], builds: { [player]: build } }).edges;
}

// ---------- 見せ方（オンライン対戦の配信・CPU対戦の表示で共通） ----------

/** 配信する状態に入れる、乱数の種の代わりの値 */
export const HIDDEN_SEED = 0;

/**
 * viewer に見せてよい部分だけにした状態：構築の下書きは本人の分だけ、トラップは本人のものと見つかったものだけ。
 * 道は allRoutes なら全員分（実行中）、そうでなければ本人の分だけ。
 * 乱数の種は 0 にする（見せると、ウイルスが次に張る線と動きを先読みできてしまう）。
 */
export function raceViewFor(state: RaceState, viewer: PlayerId | null, allRoutes = false): RaceState {
  const own = <T>(rec: Readonly<Record<PlayerId, T>>): Record<PlayerId, T> =>
    viewer !== null && rec[viewer] !== undefined ? { [viewer]: rec[viewer] } : {};
  return {
    ...state,
    builds: own(state.builds),
    routes: allRoutes ? state.routes : own(state.routes),
    traps: knownTraps(state, viewer),
    seed: HIDDEN_SEED,
  };
}

/**
 * 実行の途中までに踏まれたトラップを見えるようにしたトラップの一覧。
 * 見えていなかった（traps にない）トラップも、踏まれた点に加える。
 */
export function trapsAfterMoves(
  traps: readonly RaceTrap[],
  moves: readonly { readonly to: Point; readonly trapped?: PlayerId | null | undefined; readonly signed?: PlayerId | undefined }[],
): RaceTrap[] {
  const out = [...traps];
  for (const m of moves) {
    // 踏まれた検問と、電子署名で素通りされた検問
    const owner = m.trapped ?? m.signed;
    if (!owner) continue;
    const i = out.findIndex((t) => t.owner === owner);
    if (i >= 0) out[i] = { ...out[i]!, revealed: true };
    else out.push({ owner, at: m.to, revealed: true });
  }
  return out;
}
