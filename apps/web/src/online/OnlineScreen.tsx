import {
  MAX_NAME_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  ONLINE_ITEM_LIMIT_ON,
  levelOf,
  type PublicRoomView,
  type RoomView,
  type RoomVisibility,
} from '@delipake/protocol';
import type { RaceItem } from '@delipake/core';
import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../account/account';
import { LobbySeats } from '../components/LobbySeats';
import { loadCpuSetup, saveCpuSetup } from '../race/cpuSetup';
import { BUILD_MS, ROUTE_MS } from '../race/useRaceGame';
import { loadName, saveName, useConnection } from './connection';
import { RaceScreen } from '../race/RaceScreen';
import { useOnlineRace } from './useOnlineRace';
import { AutoStartCountdown, RoomCountdown, roomClosesAt, roomStartsAt } from './RoomCountdown';

/**
 * タイトルから来たとき：つながったら、すぐその部屋に入る／部屋を作る。
 * 「対戦する」は非公開の部屋、「募集中の部屋」の「部屋を作って募集する」は公開の部屋を作る
 */
export type OnlineAutoStart = { readonly t: 'join'; readonly code: string } | { readonly t: 'create'; readonly visibility: RoomVisibility };

/** CPUだけと始める（部屋を抜けて、この端末の中で動かす）ときの人数・制限時間・自分のアイテム */
export type LocalStart = (players: number, timer: boolean, item: RaceItem) => void;

export function OnlineScreen({ initialCode, autoStart, onBack, onLocalStart, onOffline }: {
  initialCode: string;
  autoStart?: OnlineAutoStart | null;
  onBack: () => void;
  onLocalStart: LocalStart;
  /** サーバーにつながらないときに、オフラインでCPUと遊ぶ */
  onOffline: () => void;
}) {
  const conn = useConnection();
  const ctl = useOnlineRace(conn);
  const view = conn.room?.view ?? null;
  const account = useAccount();

  // タイトルから来たときは1回だけ自動で入る（アカウントの名前で。アカウントを作れなかったときは、前に入れた名前のゲストで）
  const autoUsed = useRef(false);
  useEffect(() => {
    if (!autoStart || autoUsed.current || view || conn.status !== 'open' || account.status === 'loading') return;
    autoUsed.current = true;
    const name = account.status === 'ready' ? account.profile.name : loadName().trim() || 'ゲスト';
    if (autoStart.t === 'join') conn.send({ t: 'join', code: autoStart.code, name });
    else conn.send({ t: 'create', name, visibility: autoStart.visibility });
  }, [autoStart, view, conn, account]);
  // 試合をしていないルームは時間で閉じる。閉じたら（サーバーから知らされたとき・この端末で時間が来たとき）タイトルへ戻る
  const closesAt = roomClosesAt(conn.room);
  const startsAt = roomStartsAt(conn.room);
  const backRef = useRef(onBack);
  backRef.current = onBack;
  useEffect(() => {
    if (conn.expired > 0) backRef.current();
  }, [conn.expired]);
  const leaveRef = useRef(conn.leave);
  leaveRef.current = conn.leave;
  useEffect(() => {
    if (closesAt === null) return;
    // サーバーの知らせが届かない（回線が切れている）ときのために、少しだけ待ってから自分で抜ける
    const id = window.setTimeout(() => {
      leaveRef.current();
      backRef.current();
    }, Math.max(0, closesAt - Date.now()) + 2_000);
    return () => window.clearTimeout(id);
  }, [closesAt]);
  // 部屋を作りに来たのに入れていない（つながらない・作れなかった）ときは、準備中の表示とオフラインの入口を出す
  const preparing = autoStart?.t === 'create' && !view;

  const statusBanner =
    conn.status !== 'open' ? (
      <div className="conn-banner">{conn.status === 'connecting' ? 'サーバーに接続中…' : '接続が切れました。再接続中…'}</div>
    ) : null;

  if (ctl && view) {
    return (
      <>
        {statusBanner}
        <RaceScreen
          ctl={{
            ...ctl,
            roomClosesAt: closesAt,
            // 結果画面の「タイトルへ」は、部屋を抜けてタイトルへ戻る（抜けるだけだと「部屋を準備中…」の画面で止まってしまう）
            quit: () => {
              ctl.quit();
              onBack();
            },
            // 試合中の退出：タイトルから直接来た（自動で部屋を作った・入った）ならタイトルへ。部屋探しの画面から来たならそこへ戻る
            leave: ctl.leave && (() => {
              ctl.leave?.();
              if (autoStart) onBack();
            }),
          }}
        />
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
          closesAt={closesAt}
          startsAt={startsAt}
          onStart={() => conn.send({ t: 'start' })}
          onLocalStart={(players, timer, item) => {
            conn.leave();
            onLocalStart(players, timer, item);
          }}
          onAddBot={() => conn.send({ t: 'addBot' })}
          onRemoveBot={(playerId) => conn.send({ t: 'removeBot', playerId })}
          onVisibility={(visibility) => conn.send({ t: 'setVisibility', visibility })}
          onItem={(item) => conn.send({ t: 'setItem', item })}
          onLeave={() => {
            leave();
            // 「対戦する」で作った部屋から出たら、タイトルへ戻る（部屋を作る画面はもうない）
            if (autoStart?.t === 'create') onBack();
          }}
        />
      ) : preparing ? (
        <>
          <p className="hint">{conn.status === 'open' ? '部屋を準備中…' : 'サーバーに接続中…'}</p>
          <button onClick={onOffline}>オフラインでCPUと遊ぶ</button>
          <button className="ghost" onClick={onBack}>
            ← タイトルへ
          </button>
        </>
      ) : (
        <Entry
          initialCode={autoStart?.t === 'join' ? autoStart.code : initialCode}
          disabled={conn.status !== 'open'}
          publicRooms={conn.publicRooms}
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

/** ほかの人の部屋に入る：ルームコードを入れるか、公開ルームの一覧から選ぶ（部屋を作るのはタイトルの「対戦する」） */
function Entry(props: {
  initialCode: string;
  disabled: boolean;
  publicRooms: readonly PublicRoomView[] | null;
  onJoin: (code: string, name: string) => void;
  onListRooms: () => void;
  onBack: () => void;
}) {
  const account = useAccount();
  const [typedName, setName] = useState(loadName);
  const [code, setCode] = useState(props.initialCode);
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

      <div className="divider">または</div>

      <button disabled={props.disabled} onClick={() => setBrowsing(true)}>
        公開ルームを探す
      </button>

      <button className="ghost" onClick={props.onBack}>
        ← タイトルへ
      </button>
    </>
  );
}

const VISIBILITY_LABEL: Record<RoomVisibility, string> = { private: '非公開', public: '公開' };
const VISIBILITY_HINT: Record<RoomVisibility, string> = {
  private: 'コードを知っている人だけが入れます',
  public: 'タイトルの「募集中の部屋」に表示され、だれでも入れます',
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
  /** ルームが閉じる時刻（この端末の時計） */
  closesAt: number | null;
  /** 常駐CPUの部屋で、試合が自動で始まる時刻 */
  startsAt: number | null;
  onStart: () => void;
  onLocalStart: LocalStart;
  onAddBot: () => void;
  onRemoveBot: (playerId: string) => void;
  onVisibility: (visibility: RoomVisibility) => void;
  onItem: (item: RaceItem) => void;
  onLeave: () => void;
}) {
  const { view, me } = props;
  const isHost = view.hostId === me;
  const myItem: RaceItem = view.members.find((m) => m.playerId === me)?.item ?? 'trap';
  const left = view.signaturesLeft;
  // 自分のほかに人がいなければ（CPUだけ）、始めると部屋を抜けて端末の中で動かす。
  // そのときだけ、制限時間をなしにでき、電子署名も回数なしで使える
  const cpuOnly = !view.members.some((m) => m.playerId !== me && !m.bot);
  const bots = view.members.filter((m) => m.bot);
  const [timer, setTimer] = useState(() => loadCpuSetup().timer);
  const changeTimer = (on: boolean) => {
    setTimer(on);
    saveCpuSetup({ ...loadCpuSetup(), timer: on });
  };
  const start = () => {
    if (!cpuOnly) return props.onStart();
    saveCpuSetup({ bots: bots.length, timer, item: myItem });
    props.onLocalStart(view.members.length, timer, myItem);
  };
  const signatureNote = !ONLINE_ITEM_LIMIT_ON
    ? '何回でも使える'
    : cpuOnly
    ? 'CPUだけなら何回でも使える'
    : left === undefined
      ? 'アカウントで入った人だけ使える（ゲストは検問になる）'
      : left > 0
        ? `人と遊ぶのは今日あと${left}回（電子署名・VPN 合わせて。始めるたびに1回）`
        : '人と遊ぶ分は今日は使い切り（始めると検問になる）';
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
      {props.startsAt !== null ? <AutoStartCountdown at={props.startsAt} /> : props.closesAt !== null && <RoomCountdown at={props.closesAt} />}

      <LobbySeats
        seats={view.members.map((m) => ({
          playerId: m.playerId,
          name: m.name,
          level: m.level,
          you: m.playerId === me,
          cpu: m.bot,
          host: m.playerId === view.hostId,
          offline: !m.connected,
          item: m.playerId === me ? myItem : m.item,
          itemEdit: m.playerId === me ? { onChange: props.onItem, signatureNote } : undefined,
          // CPUは席の順に決まった相手が入るので、外せるのは最後に足したCPUだけ（CPUだけで始めるとき、端末の中でも同じ顔ぶれにするため）
          onRemove: m.bot && isHost && m.playerId === bots.at(-1)?.playerId ? () => props.onRemoveBot(m.playerId) : undefined,
        }))}
        onAdd={isHost ? props.onAddBot : undefined}
        onFill={
          isHost
            ? () => {
                for (let i = view.members.length; i < MAX_PLAYERS; i++) props.onAddBot();
              }
            : undefined
        }
      />
      <p className="hint small seat-tap-hint">枠をタップすると、くわしく見られます（自分の枠ではアイテムを選べます）</p>
      {isHost && cpuOnly && (
        <label className="toggle">
          <input type="checkbox" checked={timer} onChange={(e) => changeTimer(e.target.checked)} />
          制限時間あり（構築{BUILD_MS / 1000}秒・ルート{ROUTE_MS / 1000}秒。CPUだけのとき）
        </label>
      )}

      {isHost ? (
        <button className="primary big" disabled={view.members.length < MIN_PLAYERS} onClick={start}>
          {view.members.length < MIN_PLAYERS ? 'CPUを足すか、だれかが入ると開始できます' : cpuOnly ? 'CPUと対戦開始' : '対戦開始'}
        </button>
      ) : props.startsAt !== null ? null : (
        <p className="hint">ホストが開始するのを待っています</p>
      )}
      <button className="ghost" onClick={props.onLeave}>
        退出する
      </button>
    </>
  );
}
