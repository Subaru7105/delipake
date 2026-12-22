import { MAX_PLAYERS } from '@delipake/protocol';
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
  /** アイテムに電子署名を選んでいる（札を出す。全員に見える） */
  readonly item?: 'signature' | undefined;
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
        <li key={m.playerId} className={m.offline ? 'offline' : ''}>
          <svg viewBox="-24 -24 48 48" className="lobby-sprite">
            <PacketSprite tapeColor={playerStyle(m.playerId).color} pixel={3.5} />
          </svg>
          <span className="pname seat-name">
            {m.level !== undefined && <span className="level-tag">Lv.{m.level}</span>}
            <span className="seat-name-text">{m.name}</span>
            {m.you && <span className="you">あなた</span>}
            {m.cpu && <span className="cpu-tag">CPU</span>}
            {m.item === 'signature' && <span className="item-tag" title="アイテムに電子署名を選んでいる"><SignatureIcon /> 署名</span>}
          </span>
          <span className="pstatus">
            {m.host ? 'ホスト' : ''}
            {m.offline ? ' 切断中' : ''}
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
