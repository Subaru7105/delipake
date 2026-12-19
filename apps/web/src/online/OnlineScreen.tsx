import { MAX_NAME_LENGTH, MAX_PLAYERS, MIN_PLAYERS, type RoomView } from '@delipake/protocol';
import { useState } from 'react';
import { PacketSprite } from '../components/PacketSprite';
import { playerStyle } from '../theme';
import { loadName, saveName, useConnection } from './connection';
import { RaceScreen } from '../race/RaceScreen';
import { useOnlineRace } from './useOnlineRace';

export function OnlineScreen({ initialCode, onBack }: { initialCode: string; onBack: () => void }) {
  const conn = useConnection();
  const ctl = useOnlineRace(conn);
  const view = conn.room?.view ?? null;

  const statusBanner =
    conn.status !== 'open' ? (
      <div className="conn-banner">{conn.status === 'connecting' ? 'サーバーに接続中…' : '接続が切れました。再接続中…'}</div>
    ) : null;

  if (ctl && view) {
    return (
      <>
        {statusBanner}
        <RaceScreen ctl={ctl} badge={<span className="room-badge">#{view.code}</span>} />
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
          onLeave={leave}
        />
      ) : (
        <Entry
          initialCode={initialCode}
          disabled={conn.status !== 'open'}
          onCreate={(name) => conn.send({ t: 'create', name })}
          onJoin={(code, name) => conn.send({ t: 'join', code, name })}
          onBack={onBack}
        />
      )}
      {conn.error && <div className="message">{conn.error}</div>}
    </div>
  );
}

function Entry(props: {
  initialCode: string;
  disabled: boolean;
  onCreate: (name: string) => void;
  onJoin: (code: string, name: string) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState(loadName);
  const [code, setCode] = useState(props.initialCode);
  const validName = name.trim().length > 0;
  const commitName = () => saveName(name.trim());

  return (
    <>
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

      <button
        className="primary big"
        disabled={props.disabled || !validName}
        onClick={() => {
          commitName();
          props.onCreate(name);
        }}
      >
        ルームを作る
      </button>

      <div className="divider">または</div>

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
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        <button type="submit" disabled={props.disabled || !validName || code.trim().length !== 4}>
          参加
        </button>
      </form>

      <button className="ghost" onClick={props.onBack}>
        ← タイトルへ
      </button>
    </>
  );
}

function WaitingRoom(props: {
  view: RoomView;
  me: string;
  onStart: () => void;
  onAddBot: () => void;
  onRemoveBot: (playerId: string) => void;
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
      <div className="room-code">
        <span>ルームコード</span>
        <strong>{view.code}</strong>
      </div>
      <button onClick={copy}>{copied ? 'コピーしました' : '招待リンクをコピー'}</button>

      <ul className="players lobby">
        {view.members.map((m) => {
          const st = playerStyle(m.playerId);
          return (
            <li key={m.playerId} className={m.connected ? '' : 'offline'}>
              <svg viewBox="-24 -24 48 48" className="lobby-sprite">
                <PacketSprite tapeColor={st.color} pixel={3.5} />
              </svg>
              <span className="pname">
                {m.name}
                {m.playerId === me && <span className="you">あなた</span>}
                {m.bot && <span className="cpu-tag">CPU</span>}
              </span>
              <span className="pstatus">
                {m.playerId === view.hostId ? 'ホスト' : ''}
                {!m.connected ? ' 切断中' : ''}
                {m.bot && isHost && (
                  <button className="ghost small" onClick={() => props.onRemoveBot(m.playerId)} aria-label={`${m.name}を外す`}>
                    外す
                  </button>
                )}
              </span>
            </li>
          );
        })}
        {Array.from({ length: MAX_PLAYERS - view.members.length }, (_, i) => (
          <li key={`empty-${i}`} className="empty">
            <span className="pname">参加待ち…</span>
            {isHost && i === 0 && (
              <button className="small" onClick={props.onAddBot}>
                ＋ CPUを追加
              </button>
            )}
          </li>
        ))}
      </ul>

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
