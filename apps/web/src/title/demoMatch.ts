import {
  closeRoutes,
  createStandardRace,
  decideRaceBuild,
  decideRaceRoute,
  executeRace,
  isFinished,
  packetOf,
  resolveBuilds,
  setBuild,
  setRoute,
  type PlayerId,
  type Point,
  type RaceFrame,
  type RaceState,
} from '@delipake/core';
import { RACE_BOTS } from '@delipake/protocol';

/** タイトル画面で流す、CPUだけの試合の1ターン（構築・道を決めたあとの盤面と、実行の歩み） */
export interface DemoTurn {
  readonly base: RaceState;
  readonly next: RaceState;
  readonly frames: readonly RaceFrame[];
  readonly routes: ReadonlyMap<PlayerId, readonly Point[]>;
}

/** 長すぎる試合は途中で切る（ふつうは10ターンもかからない） */
const MAX_DEMO_TURNS = 30;

/**
 * CPUだけの試合を最後まで進めて、ターンごとの記録にする（CPU対戦と同じボットの考え方）。
 * 1試合で数十ミリ秒なので、タイトル画面を開いたときにその場で作る（毎回ちがう試合になる）
 */
export function simulateDemoMatch(players: readonly PlayerId[], seed: number): DemoTurn[] {
  const bot = (seat: number) => RACE_BOTS[seat % RACE_BOTS.length]!;
  // ボットは性格で決まったアイテムで出る（クラフトは電子署名）
  const items = Object.fromEntries(players.flatMap((id, seat) => (bot(seat).item ? [[id, bot(seat).item!]] : [])));
  let s = createStandardRace(players, undefined, seed, items);
  const turns: DemoTurn[] = [];
  while (s.phase !== 'finished' && turns.length < MAX_DEMO_TURNS) {
    const building = s;
    building.players.forEach((id, seat) => {
      if (isFinished(packetOf(building, id)!, building)) return;
      const r = setBuild(s, id, decideRaceBuild(building, id, bot(seat)));
      if (r.ok) s = r.state;
    });
    s = resolveBuilds(s);
    const routing = s;
    for (const id of routing.players) {
      if (isFinished(packetOf(routing, id)!, routing)) continue;
      const r = setRoute(s, id, decideRaceRoute(routing, id));
      if (r.ok) s = r.state;
    }
    const closed = closeRoutes(s);
    const { state: next, frames } = executeRace(closed);
    turns.push({ base: closed, next, frames, routes: new Map(Object.entries(closed.routes)) });
    s = next;
  }
  return turns;
}
