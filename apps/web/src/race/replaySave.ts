import type { PlayerId, RaceFrame, RaceState } from '@delipake/core';
import { useEffect, useRef } from 'react';
import type { RaceController } from './controller';

/**
 * 前回の自分の試合の記録（タイトルの DEMO で流す）。CPU対戦もオンライン対戦も同じ形で、
 * ターンごとに「実行の前の盤面」と「実行の歩み」を持つ（オンライン対戦は自分に見えていたものだけ）。
 * 最後まで終わった試合だけを、この端末に1つだけ残す（新しい試合で上書き）。1試合でおよそ50〜100KB
 */
export interface ReplayTurn {
  readonly base: RaceState;
  readonly frames: readonly RaceFrame[];
}

export interface SavedReplay {
  readonly me: PlayerId;
  readonly names: readonly (readonly [PlayerId, string])[];
  readonly turns: readonly ReplayTurn[];
  /** 自分の順位（同着は同じ順位。ゴールできなかったら0） */
  readonly rank: number;
  readonly savedAt: number;
}

const KEY = 'delipake.replay.v1';
/** 保存の形を変えたら上げる（古い保存は読まない） */
const VERSION = 1;

export function saveReplay(replay: SavedReplay): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ v: VERSION, ...replay }));
  } catch {
    // 容量が足りない・保存できない端末では、DEMO はCPUどうしの試合のまま
  }
}

export function loadReplay(): SavedReplay | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<SavedReplay> & { v?: number };
    if (data.v !== VERSION || typeof data.me !== 'string' || !Array.isArray(data.turns) || data.turns.length === 0 || !Array.isArray(data.names)) return null;
    const ok = data.turns.every((t) => t && typeof t === 'object' && t.base && Array.isArray(t.base.players) && Array.isArray(t.frames));
    if (!ok) return null;
    return { me: data.me, names: data.names, turns: data.turns, rank: typeof data.rank === 'number' ? data.rank : 0, savedAt: typeof data.savedAt === 'number' ? data.savedAt : 0 };
  } catch {
    return null;
  }
}

/** 順位表（同着はひとまとめ）での、その人の順位（いなければ0） */
function rankOf(ranking: readonly (readonly PlayerId[])[] | null | undefined, me: PlayerId): number {
  let rank = 1;
  for (const group of ranking ?? []) {
    if (group.includes(me)) return rank;
    rank += group.length;
  }
  return 0;
}

/**
 * 1試合ぶんのターンを集める。前の記録より前のターンが来たら、新しい試合（再戦）として集め直す。
 * 途中から入った・再読み込みで戻った試合は、記録できたターンだけになるので、1ターン目から集められたときだけ保存の形にする
 */
export class ReplayRecorder {
  private turns = new Map<number, ReplayTurn>();
  private done = false;

  add(base: RaceState, frames: readonly RaceFrame[]): void {
    const turn = base.turn;
    const last = Math.max(0, ...this.turns.keys());
    if (turn < last || (turn === 1 && last > 1)) {
      this.turns = new Map();
      this.done = false;
    }
    this.turns.set(turn, { base, frames });
  }

  /** 試合が終わったら、保存する形を返す（1回だけ。1ターン目から集められていなければ null） */
  finish(final: RaceState, me: PlayerId, names: ReadonlyMap<PlayerId, string>, now: number): SavedReplay | null {
    if (this.done) return null;
    const list = [...this.turns.entries()].sort((a, b) => a[0] - b[0]).map(([, t]) => t);
    if (list.length === 0 || list[0]!.base.turn !== 1) return null;
    this.done = true;
    return { me, names: [...names.entries()], turns: list, rank: rankOf(final.ranking, me), savedAt: now };
  }
}

/** 試合を見ている間、実行のたびにそのターンを記録し、最後まで終わったら保存する（練習試合は残さない） */
export function useReplayRecorder(ctl: RaceController): void {
  const recorder = useRef<ReplayRecorder | null>(null);
  recorder.current ??= new ReplayRecorder();
  const record = ctl.record ?? null;
  const { race, me, names, practice } = ctl;
  const finished = race.phase === 'finished' && !ctl.execution;

  useEffect(() => {
    if (!practice && record) recorder.current!.add(record.base, record.frames);
  }, [record, practice]);

  useEffect(() => {
    if (practice || !finished) return;
    const replay = recorder.current!.finish(race, me, names, Date.now());
    if (replay) saveReplay(replay);
  }, [finished, practice, me, names, race]);
}
