import { upcomingTurns, type GameState, type PlayerId } from '@delipake/core';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { playerStyle } from '../../theme';
import { PacketSprite } from '../PacketSprite';

/** 手番順の帯で、今のラウンドの後に何ラウンド先まで並べるか */
const LOOKAHEAD_ROUNDS = 3;

type TurnEntry =
  | { kind: 'turn'; key: string; id: PlayerId; now: boolean }
  | { kind: 'sep'; key: string; round: number; moving: boolean; last: boolean };

/**
 * 手番の予定表。今の人（交代の待機中は次の人）が一番左で、右へ番が来る順に、数ラウンド先まで並べる。
 * ラウンドの間には「/ 移動」の区切りを置き、誰の手番が終わると全員が進むかを示す。
 * 先のラウンドは今の配送状況から予想した順（座席順をラウンドごとに1つずらし、配送完了者を除く）。
 * 横にスクロールでき、今の人の札は左端に貼りついて見え続ける。並びが変わると各札が滑って移動する。
 */
export const TurnOrderBar = memo(function TurnOrderBar(props: {
  game: GameState;
  executing: boolean;
  active: PlayerId | null;
  me: PlayerId | null;
  nameOf: (id: PlayerId) => string;
}) {
  const { game, executing, active, me, nameOf } = props;
  const entries = useMemo(() => {
    const list: TurnEntry[] = [];
    // オンラインでは、全員が進んでいる間の盤面がすでに次のラウンドになっている
    if (executing && game.phase === 'edit') {
      list.push({ kind: 'sep', key: `sep-${game.round - 1}`, round: game.round - 1, moving: true, last: false });
    }
    for (const e of upcomingTurns(game, LOOKAHEAD_ROUNDS)) {
      if (e.kind === 'turn') {
        const now = !executing && list.length === 0 && e.player === active;
        list.push({ kind: 'turn', key: `${e.round}-${e.player}`, id: e.player, now });
      } else {
        const moving = executing && e.round === game.round && game.phase !== 'edit';
        list.push({ kind: 'sep', key: `sep-${e.round}`, round: e.round, moving, last: e.last });
      }
    }
    return list;
  }, [game, executing, active]);

  const listRef = useRef<HTMLOListElement>(null);
  // スクロールしたときだけ、左端の札の左右に影を出して後ろへ流れる札を隠す
  const [scrolled, setScrolled] = useState(false);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const lastLeft = useRef(new Map<string, number>());
  const entriesKey = entries.map((e) => e.key).join(',');
  useLayoutEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, number>();
    for (const [key, el] of itemRefs.current) {
      // スクロール位置に左右されないよう、帯の中での位置で比べる
      const left = el.offsetLeft;
      next.set(key, left);
      const before = lastLeft.current.get(key);
      if (!reduce && before !== undefined && Math.abs(before - left) > 1 && !el.classList.contains('now')) {
        el.animate([{ transform: `translateX(${before - left}px)` }, { transform: 'translateX(0)' }], {
          duration: 380,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        });
      }
    }
    lastLeft.current = next;
  }, [entriesKey]);
  const refFor = (key: string) => (el: HTMLLIElement | null) => {
    if (el) itemRefs.current.set(key, el);
    else itemRefs.current.delete(key);
  };
  const nameLabel = (id: PlayerId) => (id === me ? 'あなた' : nameOf(id));

  return (
    <ol
      ref={listRef}
      className={`turn-order ${scrolled ? 'scrolled' : ''}`}
      onScroll={(ev) => setScrolled(ev.currentTarget.scrollLeft > 2)}
      tabIndex={0}
      aria-label={`手番の予定（左から順に番が来ます。横にスクロールで${LOOKAHEAD_ROUNDS}ラウンド先まで）`}
    >
      {entries.map((e, i) => {
        if (e.kind === 'sep') {
          const prev = entries[i - 1];
          const by = prev?.kind === 'turn' ? `${nameLabel(prev.id)}の手番が終わると` : '';
          return (
            <li
              key={e.key}
              ref={refFor(e.key)}
              className={`round-sep ${e.moving ? 'moving' : ''}`}
              aria-label={
                e.moving
                  ? `ラウンド${e.round}：全員が1マス移動中`
                  : `${by}全員が1マス移動（ラウンド${e.round}${e.last ? '・最終' : ''}の終わり）`
              }
            >
              <span className="round-sep-slash" aria-hidden="true">/</span>
              <span className="round-sep-label" aria-hidden="true">{e.last ? '終了' : '移動'}</span>
              {!e.last && (
                <span className="round-sep-next" aria-hidden="true">
                  R{e.round + 1}
                </span>
              )}
            </li>
          );
        }
        const st = playerStyle(e.id);
        const mine = e.id === me;
        return (
          <li
            key={e.key}
            ref={refFor(e.key)}
            className={`${e.now ? 'now' : ''} ${mine ? 'mine' : ''}`}
            style={{ borderColor: e.now ? st.color : undefined, color: e.now ? st.color : undefined }}
            aria-current={e.now ? 'step' : undefined}
          >
            <svg viewBox="-24 -24 48 48" className="turn-order-sprite" aria-hidden="true">
              <PacketSprite tapeColor={st.color} pixel={3.5} />
            </svg>
            <span className="turn-order-symbol" style={{ color: st.color }}>{st.symbol}</span>
            <span className="turn-order-name">{nameLabel(e.id)}</span>
          </li>
        );
      })}
    </ol>
  );
});
