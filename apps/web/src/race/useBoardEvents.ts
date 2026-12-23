import type { PlayerId, Point, RaceFrame, RaceState } from '@delipake/core';
import { useEffect, useRef, useState } from 'react';
import { commentText, frameEvents, type BoardEventKind } from './commentary';

/** 実況の吹き出し */
export interface Comment {
  readonly id: number;
  readonly kind: BoardEventKind;
  readonly text: string;
  readonly mine: boolean;
}

/** 盤面に出す輪（起きた点） */
export interface BoardPing {
  readonly id: number;
  readonly kind: BoardEventKind;
  readonly at: Point;
  readonly mine: boolean;
}

/** 実況を出しておく時間 */
export const COMMENT_MS = 2600;
/** 同時に出す実況の数 */
export const MAX_COMMENTS = 2;
/** 輪を出しておく時間 */
export const PING_MS = 1300;

let nextId = 1;

/**
 * 実行の歩みが進むたびに、その歩で起きた出来事を拾って、実況・盤面の輪・自分の出来事の強い演出（hit）にする。
 * CPU対戦・オンライン対戦とも、実行中のターンの記録（record）と、何歩目まで見せたか（played）から作る。
 */
export function useBoardEvents(
  record: { readonly base: RaceState; readonly frames: readonly RaceFrame[] } | null | undefined,
  played: number | null,
  me: PlayerId,
  nameOf: (id: PlayerId) => string,
): { comments: readonly Comment[]; pings: readonly BoardPing[]; hit: { readonly id: number; readonly kind: BoardEventKind } | null } {
  const seen = useRef<{ base: RaceState | null; played: number; vpn: Set<PlayerId> }>({ base: null, played: 0, vpn: new Set() });
  const [comments, setComments] = useState<readonly Comment[]>([]);
  const [pings, setPings] = useState<readonly BoardPing[]>([]);
  const [hit, setHit] = useState<{ id: number; kind: BoardEventKind } | null>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  const nameRef = useRef(nameOf);
  nameRef.current = nameOf;

  useEffect(() => {
    const set = timers.current;
    return () => set.forEach(clearTimeout);
  }, []);

  useEffect(() => {
    const s = seen.current;
    if (!record || played === null) {
      s.base = null;
      s.played = 0;
      s.vpn = new Set();
      return;
    }
    if (s.base !== record.base) {
      s.base = record.base;
      s.played = 0;
      s.vpn = new Set();
    }
    if (played <= s.played) return;
    const events = record.frames.slice(s.played, played).flatMap((f) => frameEvents(f, me, s.vpn));
    s.played = played;
    if (events.length === 0) return;
    const later = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.current.delete(t);
        fn();
      }, ms);
      timers.current.add(t);
    };
    const name = (id: PlayerId) => (id === me ? 'あなた' : nameRef.current(id));
    const added = events.map((e) => ({ id: nextId++, e }));
    const newComments = added.map(({ id, e }) => ({ id, kind: e.kind, text: commentText(e, name), mine: e.mine }));
    setComments((cs) => [...cs, ...newComments].slice(-MAX_COMMENTS));
    setPings((ps) => [...ps, ...added.map(({ id, e }) => ({ id, kind: e.kind, at: e.at, mine: e.mine }))]);
    const ids = new Set(added.map((a) => a.id));
    later(COMMENT_MS, () => setComments((cs) => cs.filter((c) => !ids.has(c.id))));
    later(PING_MS, () => setPings((ps) => ps.filter((p) => !ids.has(p.id))));
    const mine = added.find(({ e }) => e.mine);
    if (mine) setHit({ id: mine.id, kind: mine.e.kind });
  }, [record, played, me]);

  return { comments, pings, hit };
}
