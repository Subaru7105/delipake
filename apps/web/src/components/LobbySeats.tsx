import { MAX_PLAYERS } from '@delipake/protocol';
import type { KeyboardEvent } from 'react';
import type { PlayerId } from '@delipake/core';
import { playerStyle } from '../theme';
import { PacketSprite } from './PacketSprite';
import { SignatureIcon } from './ItemPicker';

export interface LobbySeat {
  readonly playerId: PlayerId;
  readonly name: string;
  /** アカウントで入った人のレベル（オンライン対戦） */
  readonly level?: number | undefined;
  readonly you?: boolean | undefined;
  readonly cpu?: boolean | undefined;
  readonly host?: boolean | undefined;
  readonly offline?: boolean | undefined;
  /** アイテムに電子署名を選んでいる（札を出す。全員に見える）。'trap' は自分の枠だけに渡し、「検問」の札を出す */
  readonly item?: 'signature' | 'trap' | undefined;
  /** 渡すと、枠をタップしてアイテムを選べる（自分の枠） */
  readonly onItem?: (() => void) | undefined;
  /** 渡すと「外す」ボタンを出す */
  readonly onRemove?: (() => void) | undefined;
}

/**
 * 対戦前の参加者枠（オンラインの待合室とCPU対戦の準備で共通）。
 * 埋まっていない枠は「参加待ち…」で、onAdd を渡すと最初の空き枠に「＋ CPUを追加」を出す。
 * onFill を渡すと、空き枠が2つ以上あるとき、その下に「空き席をCPUで埋める」も出す（CPUだけと遊ぶとき、何度も押さなくてよいように）
 */
export function LobbySeats({ seats, onAdd, onFill, emptyLabel = '参加待ち…' }: {
  seats: readonly LobbySeat[];
  onAdd?: (() => void) | undefined;
  onFill?: (() => void) | undefined;
  emptyLabel?: string;
}) {
  const free = Math.max(0, MAX_PLAYERS - seats.length);
  return (
    <ul className="players lobby">
      {seats.map((m) => (
        <li
          key={m.playerId}
          className={`${m.offline ? 'offline' : ''}${m.onItem ? ' seat-tap' : ''}`}
          {...(m.onItem
            ? {
                role: 'button',
                tabIndex: 0,
                'aria-label': `アイテムを選ぶ（いまは${m.item === 'signature' ? '電子署名' : '検問'}）`,
                onClick: m.onItem,
                onKeyDown: (e: KeyboardEvent) => {
                  if (e.key !== 'Enter' && e.key !== ' ') return;
                  e.preventDefault();
                  m.onItem?.();
                },
              }
            : {})}
        >
          <svg viewBox="-24 -24 48 48" className="lobby-sprite">
            <PacketSprite tapeColor={playerStyle(m.playerId).color} pixel={3.5} />
          </svg>
          <span className="pname seat-name">
            {m.level !== undefined && <span className="level-tag">Lv.{m.level}</span>}
            <span className="seat-name-text">{m.name}</span>
            {m.you && <span className="you">あなた</span>}
            {m.cpu && <span className="cpu-tag">CPU</span>}
            {m.item === 'signature' && <span className="item-tag" title="アイテムに電子署名を選んでいる"><SignatureIcon /> 署名</span>}
            {m.item === 'trap' && <span className="item-tag trap-tag" title="アイテムに検問を選んでいる">🛡 検問</span>}
          </span>
          <span className="pstatus">
            {m.host ? 'ホスト' : ''}
            {m.offline ? ' 切断中' : ''}
            {m.onItem && <span className="seat-tap-mark" aria-hidden="true">›</span>}
            {m.onRemove && (
              <button className="ghost small" onClick={m.onRemove} aria-label={`${m.name}を外す`}>
                外す
              </button>
            )}
          </span>
        </li>
      ))}
      {Array.from({ length: free }, (_, i) => (
        <li key={`empty-${i}`} className="empty">
          <span className="pname">{emptyLabel}</span>
          {onAdd && i === 0 && (
            <button className="small" onClick={onAdd}>
              ＋ CPUを追加
            </button>
          )}
          {onFill && i === 1 && (
            <button className="small" onClick={onFill}>
              ＋ 空き席をCPUで埋める
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
