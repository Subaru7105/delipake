import type { PublicRoomView } from '@delipake/protocol';
import { useEffect, useState } from 'react';

/** 一覧を読み直す間隔（タイトル画面を開いている間だけ） */
const ROOMS_POLL_MS = 10_000;
/** タイトルに出す数（多いときは「ほか○件」） */
const SHOWN_ROOMS = 3;

/**
 * タイトル画面の「募集中の部屋」（公開ルームの一覧）。押すだけで入れる。
 * 部屋がないときは「部屋を作って募集する」（公開ルームを作る）で、自分が最初の1人になれる。
 * 読み込めないとき（サーバーにつながらない）は、何も出さない。
 */
export function TitleRooms({
  onJoin,
  onCreate,
  onJoinByCode,
}: {
  onJoin: (code: string) => void;
  onCreate: () => void;
  /** ルームコードで参加（オンライン対戦の入口へ） */
  onJoinByCode: () => void;
}) {
  const [rooms, setRooms] = useState<readonly PublicRoomView[] | null>(null);
  // 一覧を一度も読めなかった（サーバーにつながらない）
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.hidden) return;
      fetch('/api/rooms')
        .then((r) => (r.ok ? (r.json() as Promise<PublicRoomView[]>) : Promise.reject(new Error(String(r.status)))))
        .then((list) => {
          if (alive && Array.isArray(list)) setRooms(list);
        })
        .catch(() => {
          // つながらないときは、前の一覧のまま（初めから読めなければ、コードで参加のボタンだけ出す）
          if (alive) setFailed(true);
        });
    };
    load();
    const id = setInterval(load, ROOMS_POLL_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  const joinByCode = (
    <button className="small ghost join-code-btn" onClick={onJoinByCode}>
      ルームコードで参加
    </button>
  );
  if (rooms === null) return failed ? joinByCode : null;
  const shown = rooms.slice(0, SHOWN_ROOMS);
  return (
    <section className="title-rooms" aria-label="募集中の部屋">
      <h2 className="title-rooms-head">
        <span className={`live-dot${rooms.length > 0 ? ' on' : ''}`} aria-hidden="true" />
        募集中の部屋
      </h2>
      {shown.length === 0 ? (
        <p className="hint small">いま募集中の部屋はありません。部屋を作って、だれかが来るのを待ってみましょう</p>
      ) : (
        <ul className="title-rooms-list">
          {shown.map((r) => (
            <li key={r.code}>
              <span className="title-room-name">
                {r.hostName} さんの部屋
                {r.cpuHost && <span className="cpu-tag">CPU</span>}
              </span>
              <span className="title-room-seats">
                {r.players}/{r.maxPlayers}人
              </span>
              <button className="small primary" onClick={() => onJoin(r.code)} aria-label={`${r.hostName}${r.cpuHost ? '（CPU）' : ''} さんの部屋に参加`}>
                参加
              </button>
            </li>
          ))}
          {rooms.length > shown.length && <li className="hint small">ほか {rooms.length - shown.length} 件</li>}
        </ul>
      )}
      <button className="small" onClick={onCreate}>
        部屋を作って募集する
      </button>
      {joinByCode}
    </section>
  );
}
