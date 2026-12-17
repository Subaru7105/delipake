import type { GameState, PlayerId } from '@delipake/core';
import type { ReactNode } from 'react';
import type { GameController } from '../game/controller';
import { playerStyle } from '../theme';
import { Board } from './Board';
import { PacketSprite } from './PacketSprite';

interface Props {
  ctl: GameController;
  /** 上部バーに追加で表示するもの（ルームコードなど） */
  badge?: ReactNode;
  /** 結果画面で再戦できないときの案内 */
  waitingRestartText?: string;
}

export function GameScreen({ ctl, badge, waitingRestartText }: Props) {
  const { game } = ctl;
  const executing = ctl.execution !== null;
  const activeStyle = playerStyle(ctl.active);
  const nameOf = (id: PlayerId) => ctl.names.get(id) ?? playerStyle(id).name;
  const finished = game.phase === 'finished' && !executing;

  return (
    <div className="game">
      <header className="topbar">
        <span className="logo">DELIPAKE</span>
        {badge}
        <span className="round">
          ROUND {game.round}/{game.config.maxRounds}
        </span>
        <button className="ghost" onClick={ctl.quit}>やめる</button>
      </header>

      <div className="board-wrap">
        <Board
          game={game}
          packets={ctl.packets}
          previews={ctl.previews}
          selection={ctl.selection}
          selectionIsRemoval={ctl.selectionIsRemoval}
          activePlayer={executing ? null : ctl.active}
          interactive={ctl.canEdit}
          onTapSlot={ctl.tapSlot}
        />
        {executing && (
          <div className="banner">
            配送中… {ctl.execution!.played}/{ctl.execution!.total}
          </div>
        )}
      </div>

      <aside className="side">
        {finished ? (
          <ResultPanel
            ranking={game.ranking ?? []}
            nameOf={nameOf}
            me={ctl.me}
            onRestart={ctl.restart}
            waitingText={waitingRestartText}
            onQuit={ctl.quit}
          />
        ) : (
          <>
            <TurnPanel ctl={ctl} nameOf={nameOf} />

            {ctl.remainingMs !== null && !executing && (
              <div className="timer">
                <div
                  className="timer-fill"
                  style={{
                    width: `${(ctl.remainingMs / ctl.turnMs) * 100}%`,
                    background: ctl.remainingMs < 3000 ? '#f87171' : activeStyle.color,
                  }}
                />
                <span>{Math.ceil(ctl.remainingMs / 1000)}</span>
              </div>
            )}

            {ctl.canEdit && (
              <div className="actions">
                <button className="primary" disabled={!ctl.selection} onClick={ctl.confirm}>
                  確定
                </button>
                <button disabled={!ctl.selection} onClick={ctl.clearSelection}>
                  取消
                </button>
                <button onClick={ctl.pass}>パス</button>
              </div>
            )}

            {ctl.message && <div className="message">{ctl.message}</div>}

            <PlayerList game={game} nameOf={nameOf} me={ctl.me} disconnected={ctl.disconnected} />
          </>
        )}
      </aside>
    </div>
  );
}

function TurnPanel({ ctl, nameOf }: { ctl: GameController; nameOf: (id: PlayerId) => string }) {
  if (ctl.execution) {
    return (
      <div className="turn" style={{ borderColor: '#334155' }}>
        <span>実行フェーズ：全員のパケットが {ctl.game.config.stepsPerExecution} 歩進みます</span>
      </div>
    );
  }
  const st = playerStyle(ctl.active);
  const online = ctl.me !== null;
  const title = !ctl.active
    ? '待機中'
    : online
      ? ctl.canEdit
        ? 'あなたの手番'
        : `${nameOf(ctl.active)} の手番`
      : `${nameOf(ctl.active)} の手番`;
  const hint = !ctl.canEdit
    ? '考え中… 点線は各パケットの次の進路です'
    : ctl.selection
      ? ctl.selectionIsRemoval
        ? 'この線を切断します。もう一度タップか「確定」'
        : 'ここに線をつなぎます。もう一度タップか「確定」'
      : '線を1本つなぐか、切断してください';

  return (
    <div className={`turn ${ctl.canEdit && online ? 'my-turn' : ''}`} style={{ borderColor: st.color }}>
      <svg viewBox="-24 -24 48 48" className="turn-sprite">
        <PacketSprite tapeColor={st.color} pixel={3.5} />
      </svg>
      <div>
        <div className="turn-name" style={{ color: st.color }}>
          {st.symbol} {title}
        </div>
        <div className="hint">{hint}</div>
      </div>
    </div>
  );
}

function PlayerList(props: {
  game: GameState;
  nameOf: (id: PlayerId) => string;
  me: PlayerId | null;
  disconnected: ReadonlySet<PlayerId>;
}) {
  const { game, nameOf, me, disconnected } = props;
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
            <span className="pname">
              {nameOf(id)}
              {id === me && <span className="you">あなた</span>}
            </span>
            <span className="pstatus">{disconnected.has(id) ? '切断中' : statusText[packet.status]}</span>
            <span className="porder">{order >= 0 ? `手番 ${order + 1}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ResultPanel(props: {
  ranking: readonly (readonly PlayerId[])[];
  nameOf: (id: PlayerId) => string;
  me: PlayerId | null;
  onRestart: (() => void) | null;
  waitingText: string | undefined;
  onQuit: () => void;
}) {
  const { ranking, nameOf, me, onRestart, waitingText, onQuit } = props;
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
              <li key={id} className={id === me ? 'me' : ''}>
                <span className="rank">{r}位</span>
                <span className="chip" style={{ background: st.color }}>{st.symbol}</span>
                {nameOf(id)}
              </li>
            );
          });
        })}
      </ol>
      {!onRestart && waitingText && <p className="hint">{waitingText}</p>}
      <div className="actions">
        {onRestart && (
          <button className="primary" onClick={onRestart}>
            もう一度
          </button>
        )}
        <button onClick={onQuit}>タイトルへ</button>
      </div>
    </div>
  );
}
