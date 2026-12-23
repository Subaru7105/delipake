import { MAX_PLAYERS } from '@delipake/protocol';
import type { PlayerId, RaceItem } from '@delipake/core';
import { useState, type KeyboardEvent } from 'react';
import { playerStyle } from '../theme';
import { PacketSprite } from './PacketSprite';
import { ItemPicker, SignatureIcon, VpnIcon } from './ItemPicker';

export interface LobbySeat {
  readonly playerId: PlayerId;
  readonly name: string;
  /** アカウントで入った人のレベル（オンライン対戦） */
  readonly level?: number | undefined;
  readonly you?: boolean | undefined;
  readonly cpu?: boolean | undefined;
  readonly host?: boolean | undefined;
  readonly offline?: boolean | undefined;
  /** 選んでいるアイテム（全員に見える。省略なら検問） */
  readonly item?: RaceItem | undefined;
  /** 渡すと、詳細の中でアイテムを選び直せる（自分の枠） */
  readonly itemEdit?: { readonly onChange: (item: RaceItem) => void; readonly signatureNote?: string | undefined } | undefined;
  /** 渡すと、詳細の中に「外す」ボタンを出す */
  readonly onRemove?: (() => void) | undefined;
}

/**
 * 対戦前の参加者枠（オンラインの待合室とCPU対戦の準備で共通）。
 * 枠にはレベル・名前・ホストかどうか・詳細のマークだけを出し、枠をタップすると詳細（あなた／CPU・アイテム・つながり）を開く。
 * 自分の枠の詳細ではアイテムを選べ、外せるCPUの詳細には「外す」がある。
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
  const [openId, setOpenId] = useState<PlayerId | null>(null);
  // 開いている人が抜けたら（CPUを外したなど）、詳細も閉じる
  const open = seats.find((m) => m.playerId === openId) ?? null;
  return (
    <>
      <ul className="players lobby">
        {seats.map((m) => (
          <li
            key={m.playerId}
            className={`seat-tap${m.offline ? ' offline' : ''}${m.you ? ' mine' : ''}`}
            data-kind={m.cpu ? 'cpu' : m.you ? 'you' : 'player'}
            role="button"
            tabIndex={0}
            aria-label={`${m.name}の詳細`}
            onClick={() => setOpenId(m.playerId)}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              setOpenId(m.playerId);
            }}
          >
            <svg viewBox="-24 -24 48 48" className="lobby-sprite">
              <PacketSprite tapeColor={playerStyle(m.playerId).color} pixel={3.5} />
            </svg>
            <span className="pname seat-name">
              {m.level !== undefined && <span className="level-tag">Lv.{m.level}</span>}
              <span className="seat-name-text">{m.name}</span>
              {m.cpu && <span className="cpu-tag">CPU</span>}
            </span>
            <span className="pstatus">
              {m.host && <span className="host-tag">ホスト</span>}
              <InfoIcon />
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
      {open && <SeatDetail seat={open} onClose={() => setOpenId(null)} />}
    </>
  );
}

/** 枠をタップして開く詳細。自分ならアイテムを選べ、外せるCPUなら外せる */
function SeatDetail({ seat, onClose }: { seat: LobbySeat; onClose: () => void }) {
  const item = seat.item ?? 'trap';
  const kind = seat.cpu ? 'CPU' : seat.you ? 'あなた' : 'プレイヤー';
  return (
    <div className="pause-overlay" role="dialog" aria-modal="true" aria-label={`${seat.name}の詳細`} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="pause-card seat-detail">
        <div className="seat-detail-head">
          <svg viewBox="-24 -24 48 48" className="seat-detail-sprite" aria-hidden="true">
            <PacketSprite tapeColor={playerStyle(seat.playerId).color} pixel={3.5} />
          </svg>
          <div className="seat-detail-name">
            <strong>{seat.name}</strong>
            <span className="seat-detail-tags">
              {seat.level !== undefined && <span className="level-tag">Lv.{seat.level}</span>}
              <span className={seat.cpu ? 'cpu-tag' : seat.you ? 'you' : 'player-tag'}>{kind}</span>
              {seat.host && <span className="host-tag">ホスト</span>}
              {seat.offline && <span className="offline-tag">切断中</span>}
            </span>
          </div>
        </div>
        {seat.itemEdit ? (
          <ItemPicker value={item} onChange={seat.itemEdit.onChange} signatureNote={seat.itemEdit.signatureNote} />
        ) : (
          <p className="seat-detail-item">
            アイテム：
            {item === 'signature' ? (
              <strong className="signature-text">
                <SignatureIcon /> 電子署名
              </strong>
            ) : item === 'vpn' ? (
              <strong className="vpn-text">
                <VpnIcon /> VPN
              </strong>
            ) : (
              <strong>🛡 検問</strong>
            )}
          </p>
        )}
        {seat.onRemove && (
          <button
            onClick={() => {
              seat.onRemove?.();
              onClose();
            }}
          >
            {seat.name}を外す
          </button>
        )}
        <button className="primary" onClick={onClose} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}

/** 詳細のマーク（丸に i）。絵文字だと端末で見た目が変わるので線で描く */
function InfoIcon() {
  return (
    <svg className="seat-info" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 11v6" />
      <circle cx="12" cy="7.4" r="0.6" fill="currentColor" />
    </svg>
  );
}
