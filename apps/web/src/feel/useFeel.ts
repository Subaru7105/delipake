import { checkpointsOf, samePoint, type PlayerId, type Point, type RaceBuild, type RaceState } from '@delipake/core';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { RacePacketView } from '../race/RaceBoard';
import { checkpointsOnRoute } from '../race/draft';
import {
  feelBack,
  feelConnect,
  feelFinish,
  feelMove,
  feelPassCheckpoint,
  feelReachCheckpoint,
  feelReachGoal,
  feelStep,
  feelTrapCaught,
  feelTrapped,
  feelTrapSet,
  feelVirusHit,
  feelVirusOther,
  feelShield,
  getFeelSettings,
  subscribeFeel,
  type FeelSettings,
} from './feel';

export function useFeelSettings(): FeelSettings {
  return useSyncExternalStore(subscribeFeel, getFeelSettings, getFeelSettings);
}

/**
 * 構築の下書きの変化に手ざわりをつける（つなぐ・取りやめる・トラップ）。
 * resetKey が変わったとき（フェーズ・ターンの切り替え）は鳴らさずに覚え直す。
 */
export function useBuildFeel(build: RaceBuild, resetKey: string): void {
  const prev = useRef({ key: resetKey, adds: build.adds.length, trap: build.trap });
  useEffect(() => {
    const p = prev.current;
    prev.current = { key: resetKey, adds: build.adds.length, trap: build.trap };
    if (p.key !== resetKey) return;
    if (build.adds.length > p.adds) feelConnect(build.adds.length);
    else if (build.trap !== p.trap) feelTrapSet();
    else if (build.adds.length < p.adds) feelBack();
  }, [build, resetKey]);
}

/** 道を描くときの手ざわり：1歩ごとにドレミと音階が上がり、地点・ゴールに届いたら特別な音 */
export function useRouteFeel(race: RaceState, me: PlayerId, route: readonly Point[], resetKey: string): void {
  const hits = checkpointsOnRoute(race, me, route);
  const goalIndex = checkpointsOf(race, me).length - 1;
  const prev = useRef({ key: resetKey, len: route.length, hits: hits.length });
  useEffect(() => {
    const p = prev.current;
    prev.current = { key: resetKey, len: route.length, hits: hits.length };
    if (p.key !== resetKey) return;
    if (hits.length > p.hits) {
      if (hits.includes(goalIndex)) feelReachGoal();
      else feelReachCheckpoint();
    } else if (route.length > p.len) feelStep(route.length - 1);
    else if (route.length < p.len) feelBack();
  }, [route, hits.length, goalIndex, resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * 実行中の手ざわり：自分のコマが進む・地点を通過・ゴール・トラップにかかる／かける。
 * execKey は実行ごとに変わる値（実行中でなければ null）。
 */
export function useExecutionFeel(
  race: RaceState,
  me: PlayerId,
  packets: readonly RacePacketView[],
  sprung: readonly { readonly player: PlayerId; readonly owner: PlayerId }[],
  infected: readonly PlayerId[],
  shielded: readonly PlayerId[],
  execKey: string | null,
): void {
  const mine = packets.find((p) => p.player === me);
  const state = useRef<{ key: string | null; next: number; pos: Point | null; sprung: number; infected: number; shielded: number; steps: number }>({
    key: null,
    next: 0,
    pos: null,
    sprung: 0,
    infected: 0,
    shielded: 0,
    steps: 0,
  });
  useEffect(() => {
    const s = state.current;
    if (execKey === null || !mine) {
      state.current = { key: null, next: 0, pos: null, sprung: 0, infected: 0, shielded: 0, steps: 0 };
      return;
    }
    if (s.key !== execKey) {
      // 実行の始まり：今の位置と、次に通る地点を覚える
      state.current = { key: execKey, next: race.packets.find((p) => p.player === me)?.next ?? 0, pos: mine.position, sprung: sprung.length, infected: infected.length, shielded: shielded.length, steps: 0 };
      return;
    }
    if (sprung.length > s.sprung) {
      const fresh = sprung.slice(s.sprung);
      if (fresh.some((x) => x.player === me)) feelTrapped();
      else if (fresh.some((x) => x.owner === me)) feelTrapCaught();
      s.sprung = sprung.length;
    }
    let hitMe = false;
    if (infected.length > s.infected) {
      const fresh = infected.slice(s.infected);
      hitMe = fresh.includes(me);
      if (hitMe) feelVirusHit();
      else feelVirusOther();
      s.infected = infected.length;
    }
    if (shielded.length > s.shielded) {
      if (shielded.slice(s.shielded).includes(me)) feelShield();
      s.shielded = shielded.length;
    }
    if (s.pos && samePoint(s.pos, mine.position)) return;
    s.pos = mine.position;
    // 再送で中継局へ戻るときは鳴らさない（戻った中継局を通過したことにしない）
    if (hitMe || infected.includes(me)) return;
    const course = checkpointsOf(race, me);
    const target = course[s.next];
    s.steps += 1;
    if (target && samePoint(target, mine.position)) {
      s.next += 1;
      if (s.next >= course.length) feelFinish();
      else feelPassCheckpoint();
    } else if (!mine.trapped) feelMove(s.steps);
  }, [execKey, mine?.position.x, mine?.position.y, mine?.trapped, sprung.length, infected.length, shielded.length]); // eslint-disable-line react-hooks/exhaustive-deps
}
