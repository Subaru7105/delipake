import { EdgeIndex, nodeKey } from './board.js';
import { step } from './direction.js';
import type { Dir, GameState, Packet, PacketMove, PlayerId, Point, StepFrame } from './types.js';

/** 移動計算に必要な盤面情報。実行フェーズ中は不変。 */
export interface MovementContext {
  readonly edges: EdgeIndex;
  /** 宛先サーバーのノードキー → 宛先プレイヤー */
  readonly destinations: ReadonlyMap<string, PlayerId>;
  readonly steps: number;
}

export function movementContext(state: GameState, steps = state.config.stepsPerExecution): MovementContext {
  const destinations = new Map<string, PlayerId>();
  for (const s of state.servers) {
    if (s.kind === 'destination') destinations.set(nodeKey(s.node), s.player);
  }
  return { edges: new EdgeIndex(state.edges), destinations, steps };
}

export interface PacketRun {
  /** 1歩ごとの移動。止まった時点で打ち切られるため長さは steps 以下。 */
  readonly moves: readonly PacketMove[];
  readonly final: Packet;
}

/**
 * 1パケットの実行フェーズ分の移動を計算する。
 * - 進む方向は `dir`（矢印で選んだ方向。選んでいなければ前回の向き）で固定。自動では曲がらない。
 * - その方向に線がなければ、その場に留まる。
 * パケット同士は干渉しない（衝突処理なし）ため、各パケットを独立に計算できる。
 * 配送完了済みのパケットは動かない。誤配送で停止中のパケットはこの実行で再出発する。
 */
export function runPacket(packet: Packet, ctx: MovementContext, dir: Dir = packet.heading): PacketRun {
  if (packet.status === 'delivered') return { moves: [], final: packet };

  let position = packet.position;
  const moves: PacketMove[] = [];
  const heading = dir;

  for (let i = 0; i < ctx.steps; i++) {
    const next = step(position, dir);
    if (!ctx.edges.has(position, next)) {
      // 線がない：その場に留まる。以降の歩も同じ結果になるため打ち切る。
      moves.push({ player: packet.player, from: position, to: position, heading, outcome: 'stuck' });
      break;
    }
    const from = position;
    position = next;

    const owner = ctx.destinations.get(nodeKey(position));
    if (owner === packet.player) {
      moves.push({ player: packet.player, from, to: position, heading, outcome: 'delivered' });
      return { moves, final: { ...packet, position, heading, status: 'delivered' } };
    }
    if (owner !== undefined) {
      moves.push({ player: packet.player, from, to: position, heading, outcome: 'misdelivered' });
      return { moves, final: { ...packet, position, heading, status: 'misdelivered' } };
    }
    moves.push({ player: packet.player, from, to: position, heading, outcome: 'moved' });
  }

  return { moves, final: { ...packet, position, heading, status: 'moving' } };
}

/** プレイヤーがこのラウンドに進む方向（矢印で選んだ方向、なければ前回の向き） */
export function plannedDir(state: GameState, packet: Packet): Dir {
  return state.plans[packet.player] ?? packet.heading;
}

/** 現在の盤面のまま実行した場合の、指定プレイヤーの進路予告。 */
export function previewPath(state: GameState, player: PlayerId): PacketRun {
  const packet = state.packets.find((p) => p.player === player);
  if (!packet) throw new Error(`unknown player: ${player}`);
  return runPacket(packet, movementContext(state), plannedDir(state, packet));
}

/** 全パケットの1実行分を計算し、演出用に1歩ずつのフレームへ並べ直す。 */
export function simulateExecution(state: GameState): { frames: StepFrame[]; packets: Packet[] } {
  const ctx = movementContext(state);
  const runs = state.packets.map((p) => runPacket(p, ctx, plannedDir(state, p)));
  const frames: StepFrame[] = [];
  for (let i = 0; i < ctx.steps; i++) {
    const moves = runs.flatMap((r) => {
      const move = r.moves[i];
      return move ? [move] : [];
    });
    if (moves.length === 0) break;
    frames.push({ step: i + 1, moves });
  }
  return { frames, packets: runs.map((r) => r.final) };
}
