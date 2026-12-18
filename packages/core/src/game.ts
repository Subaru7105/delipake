import { DIRS } from './direction.js';
import { EdgeIndex, edgeKey, inBounds, isAdjacent, manhattan, nodeKey } from './board.js';
import { simulateExecution } from './movement.js';
import type {
  ActionResult,
  Delivery,
  Dir,
  Edge,
  EdgePair,
  EditAction,
  GameConfig,
  GameState,
  PlayerId,
  Point,
  StepFrame,
  TurnEdits,
} from './types.js';

const NO_EDITS: TurnEdits = { adds: [], remove: null };

export const DEFAULT_CONFIG: GameConfig = {
  width: 7,
  height: 7,
  stepsPerExecution: 1,
  maxRounds: 20,
  maxSavedAdds: 2,
};

export interface PlayerSetup {
  readonly id: PlayerId;
  readonly source: Point;
  /** 送信元から出発するときの向き */
  readonly heading: Dir;
  readonly destination: Point;
}

export interface GameSetup {
  readonly config?: Partial<GameConfig>;
  readonly players: readonly PlayerSetup[];
  /** 初期線（所有者なしとして配置される） */
  readonly initialEdges?: readonly (readonly [Point, Point])[];
}

export function createGame(setup: GameSetup): GameState {
  const config: GameConfig = { ...DEFAULT_CONFIG, ...setup.config };
  if (setup.players.length === 0) throw new Error('at least one player is required');

  const ids = new Set<PlayerId>();
  const occupied = new Set<string>();
  for (const p of setup.players) {
    if (ids.has(p.id)) throw new Error(`duplicate player id: ${p.id}`);
    ids.add(p.id);
    for (const node of [p.source, p.destination]) {
      if (!inBounds(config, node)) throw new Error(`server out of bounds: ${nodeKey(node)}`);
      if (occupied.has(nodeKey(node))) throw new Error(`servers overlap at ${nodeKey(node)}`);
      occupied.add(nodeKey(node));
    }
  }

  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const [a, b] of setup.initialEdges ?? []) {
    if (!inBounds(config, a) || !inBounds(config, b)) throw new Error('initial edge out of bounds');
    if (!isAdjacent(a, b)) throw new Error('initial edge must connect adjacent nodes');
    const key = edgeKey(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ a, b, owner: null });
  }

  const players = setup.players.map((p) => p.id);
  return {
    config,
    players,
    edges,
    servers: setup.players.flatMap((p) => [
      { node: p.source, kind: 'source' as const, player: p.id },
      { node: p.destination, kind: 'destination' as const, player: p.id },
    ]),
    packets: setup.players.map((p) => ({
      player: p.id,
      position: p.source,
      heading: p.heading,
      status: 'moving' as const,
    })),
    round: 1,
    phase: 'edit',
    turnOrder: turnOrderFor(players, new Set(), 1),
    turnIndex: 0,
    turnEdits: NO_EDITS,
    deliveries: [],
    savedAdds: {},
    plans: {},
    ranking: null,
  };
}

/** 座席順をラウンドごとに1つずつずらし、配送完了者を除いた手番順 */
export function turnOrderFor(
  players: readonly PlayerId[],
  delivered: ReadonlySet<PlayerId>,
  round: number,
): PlayerId[] {
  const shift = (round - 1) % players.length;
  const rotated = [...players.slice(shift), ...players.slice(0, shift)];
  return rotated.filter((p) => !delivered.has(p));
}

export function currentPlayer(state: GameState): PlayerId | null {
  if (state.phase !== 'edit') return null;
  return state.turnOrder[state.turnIndex] ?? null;
}

/** 編集フェーズの1手を適用する。元の state は変更しない。 */
export function applyAction(state: GameState, action: EditAction): ActionResult {
  if (state.phase !== 'edit') return { ok: false, error: 'not_edit_phase' };
  if (currentPlayer(state) !== action.player) return { ok: false, error: 'not_your_turn' };

  if (action.type === 'aim') {
    if (!DIRS.includes(action.dir)) return { ok: false, error: 'bad_direction' };
    return { ok: true, state: { ...state, plans: { ...state.plans, [action.player]: action.dir } } };
  }

  if (action.type === 'pass') return { ok: true, state: endTurn(state, action.player) };

  if (action.adds.length > addLimit(state, action.player)) return { ok: false, error: 'too_many_adds' };
  const edges = new EdgeIndex(state.edges);
  for (const pair of action.remove ? [...action.adds, action.remove] : action.adds) {
    const [a, b] = pair;
    if (!inBounds(state.config, a) || !inBounds(state.config, b)) return { ok: false, error: 'out_of_bounds' };
    if (!isAdjacent(a, b)) return { ok: false, error: 'not_adjacent' };
  }
  if (action.adds.some(([a, b]) => edges.has(a, b))) return { ok: false, error: 'edge_exists' };
  if (action.remove && !edges.has(action.remove[0], action.remove[1])) return { ok: false, error: 'edge_not_found' };
  // 同じ場所を2回は選べない（切る線は既存、つなぐ線は空きなので、つなぐ線と切る線が重なることは通常ない）
  const keys = new Set(action.adds.map(pairKey));
  if (keys.size < action.adds.length || (action.remove && keys.has(pairKey(action.remove)))) {
    return { ok: false, error: 'same_edge_twice' };
  }
  return { ok: true, state: { ...state, turnEdits: { adds: action.adds, remove: action.remove } } };
}

/** このプレイヤーが今の手番でつなげる本数（1 + パスでためた数） */
export function addLimit(state: GameState, player: PlayerId): number {
  return 1 + (state.savedAdds[player] ?? 0);
}

const pairKey = (pair: EdgePair): string => edgeKey(pair[0], pair[1]);

/** 下書きを盤面に反映した線の一覧。つないだ線の所有者は player になる。 */
export function edgesWithTurnEdits(state: GameState, player: PlayerId | null = currentPlayer(state)): readonly Edge[] {
  const { adds, remove } = state.turnEdits;
  if (adds.length === 0 && !remove) return state.edges;
  let edges = state.edges;
  if (remove) {
    const key = pairKey(remove);
    edges = edges.filter((e) => edgeKey(e.a, e.b) !== key);
  }
  if (adds.length > 0) edges = [...edges, ...adds.map(([a, b]) => ({ a, b, owner: player }))];
  return edges;
}

/** 下書きを反映した盤面（進路予告用）。手番は進めない。 */
export function withTurnEdits(state: GameState): GameState {
  const { adds, remove } = state.turnEdits;
  if (adds.length === 0 && !remove) return state;
  return { ...state, edges: edgesWithTurnEdits(state), turnEdits: NO_EDITS };
}

/**
 * 手番を終える：下書きを盤面へ反映し、次の人の番にする。
 * 何もしなかった（完全なパス）ならつなぐ回数を1つためる。つないだらためた分は0に戻る。
 */
function endTurn(state: GameState, player: PlayerId): GameState {
  const edges = edgesWithTurnEdits(state, player);
  const turnIndex = state.turnIndex + 1;
  const phase = turnIndex >= state.turnOrder.length ? 'execute' : 'edit';
  const { adds, remove } = state.turnEdits;
  const saved = state.savedAdds[player] ?? 0;
  const nextSaved =
    adds.length > 0 ? 0 : !remove ? Math.min(state.config.maxSavedAdds, saved + 1) : saved;
  const savedAdds = nextSaved === saved ? state.savedAdds : { ...state.savedAdds, [player]: nextSaved };
  return { ...state, edges, turnIndex, phase, turnEdits: NO_EDITS, savedAdds };
}

export interface ExecutionResult {
  readonly state: GameState;
  /** 演出用の1歩ごとの移動 */
  readonly frames: readonly StepFrame[];
}

/** 実行フェーズを処理し、判定して次ラウンド（または試合終了）へ進める。 */
export function executeRound(state: GameState): ExecutionResult {
  if (state.phase !== 'execute') throw new Error(`cannot execute in phase: ${state.phase}`);

  const { frames, packets } = simulateExecution(state);

  const newDeliveries: Delivery[] = [];
  for (const frame of frames) {
    for (const move of frame.moves) {
      if (move.outcome === 'delivered') {
        newDeliveries.push({ player: move.player, round: state.round, step: frame.step });
      }
    }
  }
  const deliveries = [...state.deliveries, ...newDeliveries];
  const delivered = new Set(deliveries.map((d) => d.player));

  const executed: GameState = { ...state, packets, deliveries, plans: {} };
  const finished = delivered.size === state.players.length || state.round >= state.config.maxRounds;

  if (finished) {
    return {
      frames,
      state: { ...executed, phase: 'finished', turnOrder: [], turnIndex: 0, ranking: computeRanking(executed) },
    };
  }

  const round = state.round + 1;
  return {
    frames,
    state: {
      ...executed,
      round,
      phase: 'edit',
      turnOrder: turnOrderFor(state.players, delivered, round),
      turnIndex: 0,
    },
  };
}

/**
 * 順位を計算する。
 * 1. 配送完了者：到達ラウンド → 歩数の順。同じなら同順位。
 * 2. 未到達者：宛先までのマンハッタン距離の近い順。同じなら同順位。
 */
export function computeRanking(state: GameState): PlayerId[][] {
  const groups: PlayerId[][] = [];
  const pushGrouped = <T>(items: T[], id: (t: T) => PlayerId, score: (t: T) => number) => {
    items.sort((x, y) => score(x) - score(y));
    let last: number | null = null;
    for (const item of items) {
      const s = score(item);
      if (s === last) groups[groups.length - 1]!.push(id(item));
      else groups.push([id(item)]);
      last = s;
    }
  };

  const maxSteps = state.config.stepsPerExecution + 1;
  pushGrouped([...state.deliveries], (d) => d.player, (d) => d.round * maxSteps + d.step);

  const delivered = new Set(state.deliveries.map((d) => d.player));
  const remaining = state.packets
    .filter((p) => !delivered.has(p.player))
    .map((p) => {
      const dest = state.servers.find((s) => s.kind === 'destination' && s.player === p.player);
      return { player: p.player, distance: dest ? manhattan(p.position, dest.node) : Infinity };
    });
  pushGrouped(remaining, (r) => r.player, (r) => r.distance);

  return groups;
}
