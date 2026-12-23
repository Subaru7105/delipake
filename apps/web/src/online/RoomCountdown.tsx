import { useEffect, useState } from 'react';

/** 残りがこれを切ったら、目立たせる */
const WARN_MS = 60_000;

/**
 * 試合をしていないルームが閉じるまでの残り（待合室と結果の画面）。
 * at は閉じる時刻（この端末の時計。受け取った時刻＋残り時間で求める）。1秒ごとに数え直す
 */
export function RoomCountdown({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.max(0, at - now);
  const sec = Math.ceil(left / 1000);
  const text = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return (
    <p className={`room-countdown${left <= WARN_MS ? ' warn' : ''}`} role="timer" aria-label={`この部屋はあと${text}で閉じます`}>
      <span className="room-countdown-icon" aria-hidden="true">⏳</span>
      部屋が閉じるまで <strong>{text}</strong>
      <span className="room-countdown-note">（人が入る・試合が終わると戻ります）</span>
    </p>
  );
}

/** 常駐CPUの部屋で、試合が自動で始まるまでの残り秒（待合室）。at は始まる時刻（この端末の時計） */
export function AutoStartCountdown({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);
  const sec = Math.ceil(Math.max(0, at - now) / 1000);
  return (
    <div className="auto-start" role="timer" aria-live="polite">
      <p className="auto-start-count">
        あと <strong>{sec}</strong> 秒で対戦開始
      </p>
      <p className="hint small">アイテムを選ぶなら、自分の枠をタップ</p>
    </div>
  );
}

/** 試合が自動で始まる時刻（この端末の時計）。数えていなければ null */
export function roomStartsAt(room: { readonly view: { readonly autoStartRemainingMs?: number | null }; readonly receivedAt: number } | null): number | null {
  const ms = room?.view.autoStartRemainingMs;
  return ms === undefined || ms === null ? null : room!.receivedAt + ms;
}

/** ルームが閉じる時刻（この端末の時計）。試合中・ルームにいないときは null */
export function roomClosesAt(room: { readonly view: { readonly lobbyRemainingMs?: number | null }; readonly receivedAt: number } | null): number | null {
  const ms = room?.view.lobbyRemainingMs;
  return ms === undefined || ms === null ? null : room!.receivedAt + ms;
}
