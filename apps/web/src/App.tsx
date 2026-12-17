import { useState } from 'react';
import { Board } from './components/Board';
import { PacketSprite } from './components/PacketSprite';
import { PLAYER_STYLES, playerStyle } from './theme';
import { TURN_MS, useHotseatGame } from './useHotseatGame';

export function App() {
  const g = useHotseatGame();

  if (!g.game) return <SetupScreen onStart={g.start} />;

  const { game } = g;
  const executing = g.execution !== null;
  const activeStyle = playerStyle(g.active);

  return (
    <div className="game">
      <header className="topbar">
        <span className="logo">DELIPAKE</span>
        <span className="round">
          ROUND {game.round}/{game.config.maxRounds}
        </span>
        <button className="ghost" onClick={g.quit}>やめる</button>
      </header>

      <div className="board-wrap">
        <Board
          game={game}
          packets={g.packets}
          previews={g.previews}
          selection={g.selection}
          selectionIsRemoval={g.selectionIsRemoval}
          activePlayer={executing ? null : g.active}
          interactive={game.phase === 'edit' && !executing}
          onTapSlot={g.tapSlot}
        />
        {executing && (
          <div className="banner">
            配送中… {g.execution!.played}/{g.execution!.frames.length}
          </div>
        )}
      </div>

      <aside className="side">
        {game.phase === 'finished' && !executing ? (
          <ResultPanel ranking={game.ranking ?? []} onRestart={() => g.start(game.players.length, g.timerEnabled)} onQuit={g.quit} />
        ) : (
          <>
            <div className="turn" style={{ borderColor: executing ? '#334155' : activeStyle.color }}>
              {executing ? (
                <span>実行フェーズ：全員のパケットが {game.config.stepsPerExecution} 歩進みます</span>
              ) : (
                <>
                  <svg viewBox="-24 -24 48 48" className="turn-sprite">
                    <PacketSprite tapeColor={activeStyle.color} pixel={3.5} />
                  </svg>
                  <div>
                    <div className="turn-name" style={{ color: activeStyle.color }}>
                      {activeStyle.symbol} {activeStyle.name} の手番
                    </div>
                    <div className="hint">
                      {g.selection
                        ? g.selectionIsRemoval
                          ? 'この線を切断します。もう一度タップか「確定」'
                          : 'ここに線をつなぎます。もう一度タップか「確定」'
                        : '線を1本つなぐか、切断してください'}
                    </div>
                  </div>
                </>
              )}
            </div>

            {g.remainingMs !== null && !executing && (
              <div className="timer">
                <div
                  className="timer-fill"
                  style={{
                    width: `${(g.remainingMs / TURN_MS) * 100}%`,
                    background: g.remainingMs < 3000 ? '#f87171' : activeStyle.color,
                  }}
                />
                <span>{Math.ceil(g.remainingMs / 1000)}</span>
              </div>
            )}

            <div className="actions">
              <button className="primary" disabled={!g.selection || executing} onClick={g.confirm}>
                確定
              </button>
              <button disabled={!g.selection || executing} onClick={g.clearSelection}>
                取消
              </button>
              <button disabled={executing} onClick={g.pass}>
                パス
              </button>
            </div>

            {g.message && <div className="message">{g.message}</div>}

            <PlayerList game={game} />
          </>
        )}
      </aside>
    </div>
  );
}

function PlayerList({ game }: { game: import('@delipake/core').GameState }) {
  const statusText = { moving: '配送中', misdelivered: '誤配送で停止', delivered: '配送完了' } as const;
  return (
    <ul className="players">
      {game.players.map((id) => {
        const st = playerStyle(id);
        const packet = game.packets.find((p) => p.player === id)!;
        const order = game.turnOrder.indexOf(id);
        return (
          <li key={id} className={packet.status}>
            <span className="chip" style={{ background: st.color }}>{st.symbol}</span>
            <span className="pname">{st.name}</span>
            <span className="pstatus">{statusText[packet.status]}</span>
            <span className="porder">{order >= 0 ? `手番 ${order + 1}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ResultPanel({ ranking, onRestart, onQuit }: { ranking: readonly (readonly string[])[]; onRestart: () => void; onQuit: () => void }) {
  let rank = 1;
  return (
    <div className="result">
      <h2>配送結果</h2>
      <ol>
        {ranking.map((group) => {
          const r = rank;
          rank += group.length;
          return group.map((id) => {
            const st = playerStyle(id);
            return (
              <li key={id}>
                <span className="rank">{r}位</span>
                <span className="chip" style={{ background: st.color }}>{st.symbol}</span>
                {st.name}
              </li>
            );
          });
        })}
      </ol>
      <div className="actions">
        <button className="primary" onClick={onRestart}>もう一度</button>
        <button onClick={onQuit}>タイトルへ</button>
      </div>
    </div>
  );
}

function SetupScreen({ onStart }: { onStart: (players: number, timer: boolean) => void }) {
  const [players, setPlayers] = useState(4);
  const [timer, setTimer] = useState(true);
  return (
    <div className="setup">
      <h1 className="title">DELIPAKE</h1>
      <p className="tagline">データをつなげ、届けろ。</p>
      <div className="mascots">
        {PLAYER_STYLES.slice(0, players).map((p) => (
          <svg key={p.id} viewBox="-24 -24 48 48">
            <PacketSprite tapeColor={p.color} pixel={3.5} />
          </svg>
        ))}
      </div>

      <fieldset>
        <legend>人数（1台で交代プレイ）</legend>
        <div className="segmented">
          {[2, 3, 4].map((n) => (
            <button key={n} className={n === players ? 'on' : ''} onClick={() => setPlayers(n)}>
              {n}人
            </button>
          ))}
        </div>
      </fieldset>

      <label className="toggle">
        <input type="checkbox" checked={timer} onChange={(e) => setTimer(e.target.checked)} />
        手番の制限時間 {TURN_MS / 1000}秒
      </label>

      <button className="primary big" onClick={() => onStart(players, timer)}>
        スタート
      </button>

      <details className="rules">
        <summary>ルール</summary>
        <ul>
          <li>手番では、隣り合う点の間に線を1本つなぐか、既にある線を1本切断します（誰の線でも可）。</li>
          <li>全員の手番が終わると、全パケットが一斉に3歩進みます。</li>
          <li>交差点では「直進 → 右折 → 左折 → 引き返し」の順で、線のある方向へ自動で進みます。</li>
          <li>自分の記号の宛先サーバーに着けば配送完了。他人の宛先に着くと誤配送で停止します。</li>
          <li>点線は次の実行で進む予定の経路です。線を選ぶと、変更後の経路が表示されます。</li>
        </ul>
      </details>
    </div>
  );
}
