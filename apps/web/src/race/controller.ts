import {
  isFinished,
  trapsAfterMoves,
  shieldsAfterFrames,
  signaturesAfterFrames,
  virusesAfterFrames,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceFrame,
  type RaceState,
  type RaceTrap,
  type RaceVirus,
} from '@delipake/core';
import type { MatchReward } from '@delipake/protocol';
import type { Slot } from '../geometry';
import type { RacePacketView } from './RaceBoard';

/** レース画面（RaceScreen）を動かすもの。CPU対戦とオンライン対戦で共通 */
export interface RaceController {
  readonly race: RaceState;
  readonly me: PlayerId;
  readonly names: ReadonlyMap<PlayerId, string>;
  readonly build: RaceBuild;
  readonly route: readonly Point[];
  /** 盤面のトラップ（実行中は、踏まれた時点で見えるようになる） */
  readonly traps: readonly RaceTrap[];
  /** 実行中にトラップを踏んだ人と、そのトラップの持ち主 */
  readonly sprung: readonly { readonly player: PlayerId; readonly owner: PlayerId }[];
  readonly packets: readonly RacePacketView[];
  /** ウイルス（実行中は、その歩までの位置と状態） */
  readonly viruses: readonly RaceVirus[];
  /** 実行中にウイルスにぶつかって再送になった人 */
  readonly infected: readonly PlayerId[];
  /** 実行中にウイルスを足止めした検問の持ち主 */
  readonly virusTrapped: readonly PlayerId[];
  /** 盾を持っている人（実行中は、その歩まで） */
  readonly shields: readonly PlayerId[];
  /** 実行中に盾でウイルスを防いだ人 */
  readonly shielded: readonly PlayerId[];
  /** まだ使っていない電子署名を持っている人（実行中は、その歩まで） */
  readonly signatures: readonly PlayerId[];
  /** 実行中に電子署名で検問を素通りした人と、その検問の持ち主 */
  readonly signed: readonly { readonly player: PlayerId; readonly owner: PlayerId }[];
  /** まだ VPN を使っていない人（全員に見せる） */
  readonly vpns: readonly PlayerId[];
  /** 今の歩で、自分の VPN の線の上を進んだ人（特急の演出） */
  readonly express: readonly PlayerId[];
  /** 実行中に見せる全員の道 */
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]> | null;
  readonly execution: { readonly played: number; readonly total: number } | null;
  /** 実行中のターンの、実行の前の盤面と歩み（前回の試合として DEMO に残す。replaySave.ts） */
  readonly record?: { readonly base: RaceState; readonly frames: readonly RaceFrame[] } | null;
  /** 今のフェーズの残り時間（制限時間なしなら null） */
  readonly remainingMs: number | null;
  readonly phaseMs: number;
  readonly notice: string | null;
  readonly finishedMe: boolean;
  /** 今のフェーズを終えて、ほかの人を待っている（オンライン対戦） */
  readonly waiting: boolean;
  draw(slot: Slot): void;
  /** 一筆書きの構築：なぞり始めの下書きに、なぞった点の列を反映する */
  stroke(base: RaceBuild, path: readonly Point[], noStock: boolean): void;
  /** 一筆書きの構築を終える（1手として元に戻せるようにする） */
  strokeEnd(base: RaceBuild): void;
  /** この構築でつなぐ予定の線をすべて取りやめる */
  cancelAdds(): void;
  trap(at: Point): void;
  /** VPN を使う・やめる（構築中。アイテムに VPN を選んだ人だけ） */
  toggleVpn(): void;
  undo: (() => void) | null;
  redo: (() => void) | null;
  /** 構築を締め切る（準備OK） */
  ready(): void;
  setRoute(route: Point[]): void;
  clearRoute(): void;
  /** 道を決める */
  decide(): void;
  readonly pause: { readonly paused: boolean; toggle(): void } | null;
  /** 試合の後、ルームが閉じる時刻（オンライン対戦。結果の画面に残りを出す） */
  readonly roomClosesAt?: number | null;
  /** チュートリアルの練習試合（コーチの吹き出しを出す。CPU対戦だけ） */
  readonly practice?: boolean;
  quit(): void;
  /** 対戦をやめて、途中経過も消す（CPU対戦の一時停止メニューの「対戦を終了」。quit は途中経過を残す） */
  readonly end?: (() => void) | undefined;
  /** 再戦（オンライン対戦ではホストだけ） */
  readonly restart: (() => void) | null;
  /** 再戦を待つ間の説明（オンライン対戦でホスト以外） */
  readonly waitingRestartText?: string | undefined;
  /** CPUが操作している人（オンライン対戦のCPUの席と、回線が切れてCPUに切り替わった人。コマに札を出す） */
  readonly cpu?: readonly PlayerId[];
  /** 回線が切れて、CPUが代わりに操作している人（オンライン対戦） */
  readonly offline?: readonly PlayerId[];
  /** offline のうち、自分で退出した人（もう戻らない） */
  readonly left?: readonly PlayerId[];
  /** 試合の途中で退出する（オンライン対戦。抜けた席はCPUが引き継ぐ） */
  readonly leave?: (() => void) | undefined;
  /** 試合でもらった経験値（オンライン対戦で、アカウントで遊んだ人だけ） */
  readonly reward?: MatchReward | null | undefined;
}

/** 実行の再生途中のパケット */
export function packetsAt(base: RaceState, frames: readonly RaceFrame[], played: number): RacePacketView[] {
  const views = new Map<PlayerId, RacePacketView>(
    base.packets.map((p) => [p.player, { player: p.player, position: p.position, finished: isFinished(p, base) }]),
  );
  for (const frame of frames.slice(0, played)) {
    for (const m of frame.moves) {
      const prev = views.get(m.player);
      if (prev) views.set(m.player, { ...prev, position: m.to, finished: prev.finished || m.finished, trapped: !!m.trapped });
    }
  }
  return [...views.values()];
}

/** 実行の再生途中までに踏まれたトラップ（誰が誰のを踏んだか）と、その時点で見えるトラップ */
export function trapsAt(
  base: RaceState,
  frames: readonly RaceFrame[],
  played: number,
): { sprung: { player: PlayerId; owner: PlayerId }[]; traps: RaceTrap[] } {
  const moves = frames.slice(0, played).flatMap((f) => f.moves);
  return {
    sprung: moves.flatMap((m) => (m.trapped ? [{ player: m.player, owner: m.trapped }] : [])),
    // ウイルスが踏んだ検問も見えるようになる
    traps: trapsAfterMoves(base.traps, [...moves, ...frames.slice(0, played).flatMap((f) => f.viruses ?? [])]),
  };
}

/** 実行していないときの、盤面のままの値（virusesAt と同じ形） */
export function idleStatus(race: RaceState | null): ReturnType<typeof virusesAt> {
  return {
    viruses: [...(race?.viruses ?? [])],
    infected: [],
    virusTrapped: [],
    shields: [...(race?.shields ?? [])],
    shielded: [],
    signatures: [...(race?.signatures ?? [])],
    signed: [],
    vpns: [...(race?.vpns ?? [])],
    express: [],
  };
}

/** 実行の再生途中のウイルスと、それまでにぶつかった人（盾・電子署名の使いみちも一緒に） */
export function virusesAt(
  base: RaceState,
  frames: readonly RaceFrame[],
  played: number,
): {
  viruses: RaceVirus[];
  infected: PlayerId[];
  virusTrapped: PlayerId[];
  shields: PlayerId[];
  shielded: PlayerId[];
  signatures: PlayerId[];
  signed: { player: PlayerId; owner: PlayerId }[];
  /** まだ VPN を使っていない人 */
  vpns: PlayerId[];
  /** 今の歩で、自分の VPN の線の上を進んだ人（特急の演出） */
  express: PlayerId[];
} {
  return {
    vpns: [...(base.vpns ?? [])],
    express: played > 0 ? (frames[played - 1]?.moves ?? []).filter((m) => m.vpn).map((m) => m.player) : [],
    ...shieldsAfterFrames(base.shields ?? [], frames, played),
    ...signaturesAfterFrames(base.signatures ?? [], frames, played),
    viruses: virusesAfterFrames(base.viruses, frames, played, base.turn),
    infected: frames.slice(0, played).flatMap((f) => (f.viruses ?? []).flatMap((v) => v.hits)),
    virusTrapped: frames.slice(0, played).flatMap((f) => (f.viruses ?? []).flatMap((v) => (v.trapped ? [v.trapped] : []))),
  };
}
