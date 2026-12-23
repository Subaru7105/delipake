import type { PlayerId, RaceState } from '@delipake/core';
import type { MatchReward } from '@delipake/protocol';
import { useEffect, useRef, useState } from 'react';
import { claimCpuBonus } from '../account/account';
import type { RaceController } from './controller';

/** 順位表（同着はひとまとめ）での、その人の順位（いなければ0） */
export function rankIn(ranking: readonly (readonly PlayerId[])[] | null, me: PlayerId): number {
  let rank = 1;
  for (const group of ranking ?? []) {
    if (group.includes(me)) return rank;
    rank += group.length;
  }
  return 0;
}

/**
 * CPU対戦が最後まで終わったら、経験値を受け取り（何回でも）、結果画面に出す経験値を返す。
 * 同じ試合で2回は受け取りに行かない（前の受け取りからすぐだと、0と理由が返る）
 */
export function useCpuBonus(ctl: RaceController | null, enabled: boolean): MatchReward | null {
  const [got, setGot] = useState<{ readonly race: RaceState; readonly reward: MatchReward } | null>(null);
  const askedFor = useRef<RaceState | null>(null);
  const race = ctl?.race ?? null;
  const me = ctl?.me;
  const finished = race?.phase === 'finished' && !ctl?.execution;
  useEffect(() => {
    if (!enabled || !race || !finished || me === undefined || askedFor.current === race) return;
    askedFor.current = race;
    const rank = rankIn(race.ranking, me);
    const item = race.signers?.includes(me) ? 'signature' : race.vpnUsers?.includes(me) ? 'vpn' : 'trap';
    void claimCpuBonus({ item, players: race.players.length, rank }).then((bonus) => {
      if (bonus) setGot({ race, reward: { ...bonus, kind: 'cpu', rank } });
    });
  }, [enabled, race, finished, me]);
  return got && got.race === race ? got.reward : null;
}
