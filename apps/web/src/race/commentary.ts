import type { PlayerId, Point, RaceFrame } from '@delipake/core';

/**
 * 実行中の出来事（実況の吹き出しと、盤面の演出に使う）。
 * trap：検問で足止め／virusTrap：検問がウイルスを足止め／signature：電子署名で素通り／vpn：VPN で特急／
 * shield：盾でウイルスをはじいた／virus：ウイルスにぶつかって再送／goal：ゴール
 */
export type BoardEventKind = 'trap' | 'virusTrap' | 'signature' | 'vpn' | 'shield' | 'virus' | 'goal';

export interface BoardEvent {
  readonly kind: BoardEventKind;
  /** 起きた点（盤面の演出の輪を出す所） */
  readonly at: Point;
  /** 主役（足止めされた人・素通りした人・特急の人など） */
  readonly player: PlayerId;
  /** 検問の持ち主（trap・virusTrap・signature） */
  readonly owner?: PlayerId;
  /** 自分が関わる出来事か（自分が主役か、自分の検問か）。強い演出にする */
  readonly mine: boolean;
}

/**
 * 1歩ぶんの出来事を拾う。VPN の特急は1ターンに1人1回だけ（vpnSeen に覚えておく。毎歩出すとうるさいため）
 */
export function frameEvents(frame: RaceFrame, me: PlayerId | null, vpnSeen: Set<PlayerId>): BoardEvent[] {
  const out: BoardEvent[] = [];
  const mine = (...ids: (PlayerId | undefined)[]) => me !== null && ids.includes(me);
  for (const m of frame.moves) {
    if (m.trapped) out.push({ kind: 'trap', at: m.to, player: m.player, owner: m.trapped, mine: mine(m.player, m.trapped) });
    if (m.signed) out.push({ kind: 'signature', at: m.to, player: m.player, owner: m.signed, mine: mine(m.player, m.signed) });
    if (m.vpn && !vpnSeen.has(m.player)) {
      vpnSeen.add(m.player);
      out.push({ kind: 'vpn', at: m.to, player: m.player, mine: mine(m.player) });
    }
    if (m.finished) out.push({ kind: 'goal', at: m.to, player: m.player, mine: mine(m.player) });
  }
  for (const v of frame.viruses ?? []) {
    if (v.trapped) out.push({ kind: 'virusTrap', at: v.to, player: v.trapped, owner: v.trapped, mine: mine(v.trapped) });
    for (const p of v.shielded ?? []) out.push({ kind: 'shield', at: v.bounce ?? v.to, player: p, mine: mine(p) });
    for (const p of v.hits) out.push({ kind: 'virus', at: v.to, player: p, mine: mine(p) });
  }
  return out;
}

/** 実況の一言（盤面の下の欄の説明と分けて、実況らしい言い回しにする） */
export function commentText(e: BoardEvent, nameOf: (id: PlayerId) => string): string {
  const who = nameOf(e.player);
  const owner = e.owner ? nameOf(e.owner) : '';
  switch (e.kind) {
    case 'trap':
      return `おっと、${who}が${owner}の検問に捕まった！`;
    case 'virusTrap':
      return `${owner}の検問、ウイルスをがっちりブロック！`;
    case 'signature':
      return `${who}、電子署名で検問をすり抜けた！`;
    case 'vpn':
      return `${who}が VPN の専用線でぶっ飛ばす！`;
    case 'shield':
      return `${who}の盾がウイルスをはね返した！`;
    case 'virus':
      return `あーっと！${who}がウイルスに捕まって再送！`;
    case 'goal':
      return `${who}、ゴールイン！`;
  }
}
