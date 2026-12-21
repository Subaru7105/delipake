import { MAX_PLAYERS } from '@delipake/protocol';
import type { PlayerId } from '@delipake/core';
import { playerStyle } from '../theme';
import { PacketSprite } from './PacketSprite';

export interface LobbySeat {
  readonly playerId: PlayerId;
  readonly name: string;
  /** アカウントで入った人のレベル（オンライン対戦） */
  readonly level?: number | undefined;
  readonly you?: boolean | undefined;
  readonly cpu?: boolean | undefined;
  readonly host?: boolean | undefined;
  readonly offline?: boolean | undefined;
  /** 渡すと「外す」ボタンを出す */
  readonly onRemove?: (() => void) | undefined;
}

/**
 * 対戦前の参加者枠（オンラインの待合室とCPU対戦の準備で共通）。
 * 埋まっていない枠は「参加待ち…」で、onAdd を渡すと最初の空き枠に「＋ CPUを追加」を出す
 */
export function LobbySeats({ seats, onAdd, emptyLabel = '参加待ち…' }: {
  seats: readonly LobbySeat[];
  onAdd?: (() => void) | undefined;
  emptyLabel?: string;
}) {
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
      {Array.from({ length: Math.max(0, MAX_PLAYERS - seats.length) }, (_, i) => (
        <li key={`empty-${i}`} className="empty">
          <span className="pname">{emptyLabel}</span>
          {onAdd && i === 0 && (
            <button className="small" onClick={onAdd}>
              ＋ CPUを追加
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
