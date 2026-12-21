import {
  MAX_NAME_LENGTH,
  MIN_PLAYERS,
  levelOf,
  type PublicRoomView,
  type RoomView,
  type RoomVisibility,
} from '@delipake/protocol';
import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../account/account';
import { LobbySeats } from '../components/LobbySeats';
import { loadName, saveName, useConnection } from './connection';
import { RaceScreen } from '../race/RaceScreen';
import { useOnlineRace } from './useOnlineRace';

/** タイトルの「募集中の部屋」から来たとき：つながったら、すぐその部屋に入る／公開ルームを作る */
export type OnlineAutoStart = { readonly t: 'join'; readonly code: string } | { readonly t: 'create' };

export function OnlineScreen({ initialCode, autoStart, onBack }: { initialCode: string; autoStart?: OnlineAutoStart | null; onBack: () => void }) {
  const conn = useConnection();
  const ctl = useOnlineRace(conn);
  const view = conn.room?.view ?? null;
  const account = useAccount();

  // タイトルから来たときは1回だけ自動で入る（アカウントの名前で。つながらない・アカウントがないときは、入力欄に入れておくだけ）
  const autoUsed = useRef(false);
  useEffect(() => {
    if (!autoStart || autoUsed.current || view || conn.status !== 'open' || account.status !== 'ready') return;
    autoUsed.current = true;
    const name = account.profile.name;
    if (autoStart.t === 'join') conn.send({ t: 'join', code: autoStart.code, name });
    else conn.send({ t: 'create', name, visibility: 'public' });
  }, [autoStart, view, conn, account]);

  const statusBanner =
    conn.status !== 'open' ? (
      <div className="conn-banner">{conn.status === 'connecting' ? 'サーバーに接続中…' : '接続が切れました。再接続中…'}</div>
    ) : null;

  if (ctl && view) {
    return (
      <>
        {statusBanner}
        <RaceScreen ctl={ctl} />
      </>
    );
  }

  const leave = () => {
    conn.leave();
  };

  return (
    <div className="setup">
      {statusBanner}
      <h1 className="title small">DELIPAKE</h1>
      {view && conn.session ? (
        <WaitingRoom
          view={view}
          me={conn.session.playerId}
          onStart={() => conn.send({ t: 'start' })}
          onAddBot={() => conn.send({ t: 'addBot' })}
          onRemoveBot={(playerId) => conn.send({ t: 'removeBot', playerId })}
          onVisibility={(visibility) => conn.send({ t: 'setVisibility', visibility })}
          onLeave={leave}
        />
      ) : (
        <Entry
          initialCode={autoStart?.t === 'join' ? autoStart.code : initialCode}
          initialVisibility={autoStart?.t === 'create' ? 'public' : 'private'}
          disabled={conn.status !== 'open'}
          publicRooms={conn.publicRooms}
          onCreate={(name, visibility) => conn.send({ t: 'create', name, visibility })}
          onJoin={(code, name) => conn.send({ t: 'join', code, name })}
          onListRooms={conn.listRooms}
          onBack={onBack}
        />
      )}
      {conn.error && <div className="message">{conn.error}</div>}
    </div>
  );
}

/** 公開ルームの一覧を取り直す間隔 */
const LIST_POLL_MS = 3000;

function Entry(props: {
  initialCode: string;
  initialVisibility: RoomVisibility;
  disabled: boolean;
  publicRooms: readonly PublicRoomView[] | null;
  onCreate: (name: string, visibility: RoomVisibility) => void;
  onJoin: (code: string, name: string) => void;
  onListRooms: () => void;
  onBack: () => void;
}) {
  const account = useAccount();
  const [typedName, setName] = useState(loadName);
  const [code, setCode] = useState(props.initialCode);
  const [visibility, setVisibility] = useState<RoomVisibility>(props.initialVisibility);
  const [browsing, setBrowsing] = useState(false);
  // アカウントがあれば、その名前で入る（変えるのはプロフィールで）。サーバーにつながらないときだけ手で入れる
  const name = account.status === 'ready' ? account.profile.name : typedName;
  const validName = account.status !== 'loading' && name.trim().length > 0;
  const commitName = () => {
    if (account.status !== 'ready') saveName(name.trim());
  };

  const nameField =
    account.status === 'ready' ? (
      <div className="entry-name">
        <span className="entry-name-label">あなたの名前</span>
        <strong>{account.profile.name}</strong>
        <span className="level-tag">Lv.{levelOf(account.profile.xp).level}</span>
        <span className="hint small">名前はタイトルのプロフィールで変えられます</span>
      </div>
    ) : account.status === 'loading' ? (
      <p className="hint">アカウントを読み込み中…</p>
    ) : (
    <label className="field">
      <span>あなたの名前</span>
      <input
        value={name}
        maxLength={MAX_NAME_LENGTH}
        placeholder="パケ太郎"
        autoComplete="nickname"
        onChange={(e) => setName(e.target.value)}
      />
    </label>
    );

  if (browsing) {
    return (
      <>
        {nameField}
        <PublicRoomList
          rooms={props.publicRooms}
          disabled={props.disabled || !validName}
          onRefresh={props.onListRooms}
          onJoin={(roomCode) => {
            commitName();
            props.onJoin(roomCode, name);
          }}
        />
        <button className="ghost" onClick={() => setBrowsing(false)}>
          ← もどる
        </button>
      </>
    );
  }

  return (
    <>
      {nameField}

      <div className="visibility-pick" role="radiogroup" aria-label="ルームの種類">
        {(['private', 'public'] as const).map((v) => (
          <button
            key={v}
            role="radio"
            aria-checked={visibility === v}
            className={visibility === v ? 'on' : ''}
            onClick={() => setVisibility(v)}
          >
            {VISIBILITY_LABEL[v]}
          </button>
        ))}
      </div>
      <p className="hint small">{VISIBILITY_HINT[visibility]}</p>
      <button
        className="primary big"
        disabled={props.disabled || !validName}
        onClick={() => {
          commitName();
          props.onCreate(name, visibility);
        }}
      >
        ルームを作る
      </button>

      <div className="divider">または</div>

      <button disabled={props.disabled} onClick={() => setBrowsing(true)}>
        公開ルームを探す
      </button>

      <form
        className="join-row"
        onSubmit={(e) => {
          e.preventDefault();
          commitName();
          props.onJoin(code, name);
        }}
      >
        <input
          className="code-input"
          value={code}
          maxLength={4}
          placeholder="コード"
          aria-label="ルームコード"
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <button type="submit" disabled={props.disabled || !validName || code.trim().length !== 4}>
          コードで参加
        </button>
      </form>

      <button className="ghost" onClick={props.onBack}>
        ← タイトルへ
      </button>
    </>
  );
}

const VISIBILITY_LABEL: Record<RoomVisibility, string> = { private: '非公開', public: '公開' };
const VISIBILITY_HINT: Record<RoomVisibility, string> = {
  private: 'コードを知っている人だけが入れます',
  public: '「公開ルームを探す」に表示され、だれでも入れます',
};

function PublicRoomList(props: {
  rooms: readonly PublicRoomView[] | null;
  disabled: boolean;
  onRefresh: () => void;
  onJoin: (code: string) => void;
}) {
  const { onRefresh } = props;
  useEffect(() => {
    onRefresh();
    const id = setInterval(onRefresh, LIST_POLL_MS);
    return () => clearInterval(id);
  }, [onRefresh]);

  return (
    <section className="room-list">
      <h2>公開ルーム</h2>
      {props.rooms === null ? (
        <p className="hint">読み込み中…</p>
      ) : props.rooms.length === 0 ? (
        <p className="hint">いま参加できる公開ルームはありません。自分で作ってみましょう</p>
      ) : (
        <ul>
          {props.rooms.map((r) => (
            <li key={r.code}>
              <span className="pname">{r.hostName}のルーム</span>
              <span className="room-count">
                {r.players}/{r.maxPlayers}人
              </span>
              <button className="small" disabled={props.disabled} onClick={() => props.onJoin(r.code)}>
                参加
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function WaitingRoom(props: {
  view: RoomView;
  me: string;
  onStart: () => void;
  onAddBot: () => void;
  onRemoveBot: (playerId: string) => void;
  onVisibility: (visibility: RoomVisibility) => void;
  onLeave: () => void;
}) {
  const { view, me } = props;
  const isHost = view.hostId === me;
  const [copied, setCopied] = useState(false);
  const inviteUrl = `${location.origin}${location.pathname}?room=${view.code}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // クリップボードが使えない環境ではコードを口頭で伝えてもらう
    }
  };

  return (
    <>
      <div className="room-code-wrap">
        <div className="room-code">
          <span>ルームコード</span>
          <strong>{view.code}</strong>
          <button
            className={`copy-btn${copied ? ' done' : ''}`}
            onClick={copy}
            aria-label="招待リンクをコピー"
            title="招待リンクをコピー"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              {copied ? (
                <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <>
                  <rect x="8.5" y="8.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
                  <path d="M15.5 5.5v-.5a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 5v8A1.5 1.5 0 0 0 6 14.5h.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </>
              )}
            </svg>
          </button>
        </div>
        {/* 何がコピーされたか（コードではなく招待リンク）をここで伝える。高さが変わらないよう枠の下に重ねて出す */}
        <p className={`copy-note${copied ? ' show' : ''}`} role="status">
          {copied ? '招待リンクをコピーしました' : ''}
        </p>
      </div>
      <div className="room-visibility">
        <span className={`vis-tag ${view.visibility}`}>{VISIBILITY_LABEL[view.visibility]}のルーム</span>
        {isHost && (
          <button
            className="small"
            onClick={() => props.onVisibility(view.visibility === 'public' ? 'private' : 'public')}
          >
            {view.visibility === 'public' ? '非公開にする' : '公開にする'}
          </button>
        )}
      </div>
      <p className="hint small">{VISIBILITY_HINT[view.visibility]}</p>

      <LobbySeats
        seats={view.members.map((m) => ({
          playerId: m.playerId,
          name: m.name,
          level: m.level,
          you: m.playerId === me,
          cpu: m.bot,
          host: m.playerId === view.hostId,
          offline: !m.connected,
          onRemove: m.bot && isHost ? () => props.onRemoveBot(m.playerId) : undefined,
        }))}
        onAdd={isHost ? props.onAddBot : undefined}
      />

      {isHost ? (
        <button className="primary big" disabled={view.members.length < MIN_PLAYERS} onClick={props.onStart}>
          {view.members.length < MIN_PLAYERS ? `あと${MIN_PLAYERS - view.members.length}人で開始できます` : '対戦開始'}
        </button>
      ) : (
        <p className="hint">ホストが開始するのを待っています</p>
      )}
      <button className="ghost" onClick={props.onLeave}>
        退出する
      </button>
    </>
  );
}
