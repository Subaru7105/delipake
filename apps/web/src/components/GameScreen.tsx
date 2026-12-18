import { DIRS, EdgeIndex, inBounds, remainingEdits, step, type Dir, type GameState, type PlayerId } from '@delipake/core';
import { useMemo, type ReactNode } from 'react';
import type { GameController, Handover } from '../game/controller';
import { playerStyle } from '../theme';
import { AimStick, type DirAvailability } from './AimStick';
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
  const aim = executing || finished ? null : ctl.aim;
  const showHandover = !!ctl.handover && !executing && !finished;
  const aimPlayer = aim?.player ?? null;
  const available = useMemo(() => availability(game, aimPlayer), [game, aimPlayer]);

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

      <div className="board-col">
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
        {!finished && <AimStick aim={aim} available={available} />}
      </div>

      {/* 交代の待機：画面全体を薄く覆う（スティックと待機カードはその上に出す） */}
      {showHandover && <div className="handover-veil" aria-hidden="true" />}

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
            {showHandover ? (
              <HandoverCard handover={ctl.handover!} name={nameOf(ctl.handover!.player)} />
            ) : (
              <TurnPanel ctl={ctl} nameOf={nameOf} />
            )}

            {ctl.remainingMs !== null && !executing && !ctl.handover && (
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

            {ctl.canEdit && <EditSlots game={game} />}

            {ctl.canEdit && (
              <div className="actions">
                <button className="primary" disabled={!ctl.selection} onClick={ctl.confirm}>
                  確定
                </button>
                <button disabled={!ctl.selection} onClick={ctl.clearSelection}>
                  取消
                </button>
                <button onClick={ctl.pass}>{usedAny(game) ? '手番終了' : 'パス'}</button>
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

const usedAny = (game: GameState) => game.turnEdits.add !== null || game.turnEdits.remove !== null;

/** この手番で使える編集の枠：つなぐ1本・切る1本。使ったものは済みにする */
function EditSlots({ game }: { game: GameState }) {
  const left = remainingEdits(game);
  return (
    <div className="edit-slots" aria-label="この手番でできる編集">
      <span className={left.add ? '' : 'used'}>{left.add ? '＋ つなぐ 1本' : '✓ つないだ'}</span>
      <span className={left.remove ? '' : 'used'}>{left.remove ? '× 切る 1本' : '✓ 切った'}</span>
    </div>
  );
}

/** スティックに出す、パケットの今いる場所から見た各方向の状態 */
function availability(game: GameState, player: PlayerId | null): Record<Dir, DirAvailability> | null {
  const packet = player ? game.packets.find((p) => p.player === player) : undefined;
  if (!packet) return null;
  const edges = new EdgeIndex(game.edges);
  const result = {} as Record<Dir, DirAvailability>;
  for (const d of DIRS) {
    const next = step(packet.position, d);
    result[d] = { inBounds: inBounds(game.config, next), open: edges.has(packet.position, next) };
  }
  return result;
}

/**
 * 交代の待機。画面は薄く覆われ（盤面は透けて見える）、このカードで何秒後に誰の番かを一目で示す。
 * カードは情報欄の先頭に置き、盤面とスティックを隠さない。
 */
function HandoverCard({ handover, name }: { handover: Handover; name: string }) {
  const st = playerStyle(handover.player);
  const sec = Math.ceil(handover.remainingMs / 1000);
  return (
    <div className="handover" role="status" aria-live="polite">
      <div className="handover-card" style={{ borderColor: st.color }}>
        {handover.isMe ? (
          <>
            <div className="handover-lead">
              あと <span className="handover-count">{sec}</span> 秒で開始
            </div>
            <div className="handover-title" style={{ color: st.color }}>
              次はあなたの番です
            </div>
          </>
        ) : (
          <>
            <div className="handover-lead">
              待機 <span className="handover-count">{sec}</span> 秒後
            </div>
            <div className="handover-title">
              次は{' '}
              <span style={{ color: st.color }}>
                {st.symbol} {name}
              </span>{' '}
              さんの番です
            </div>
          </>
        )}
        <div className="handover-bar">
          <div
            className="handover-fill"
            style={{ width: `${(handover.remainingMs / handover.totalMs) * 100}%`, background: st.color }}
          />
        </div>
        {handover.skip && <div className="handover-hint">待機中もスティックで進む方向を選べます</div>}
        {handover.skip && (
          <button className="primary" onClick={handover.skip}>
            すぐ始める
          </button>
        )}
      </div>
    </div>
  );
}

function editHint(game: GameState): string {
  const left = remainingEdits(game);
  if (left.add && left.remove) return '点から隣の点へなぞって、線を1本つなぎ・1本切れます（片方だけでもOK）。進む方向は下のスティックで';
  if (left.add) return 'あと1本つなげます。終えるなら「手番終了」';
  return 'あと1本切れます。終えるなら「手番終了」';
}

function TurnPanel({ ctl, nameOf }: { ctl: GameController; nameOf: (id: PlayerId) => string }) {
  if (ctl.execution) {
    return (
      <div className="turn" style={{ borderColor: '#334155' }}>
        <span>実行フェーズ：全員のパケットが {ctl.game.config.stepsPerExecution} マス進みます</span>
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
  const hint = ctl.handover
    ? 'まもなく手番が始まります'
    : !ctl.canEdit
    ? '考え中… 点線は各パケットの次の進路です'
    : ctl.selection
      ? ctl.selectionIsRemoval
        ? 'この線を切断します。「確定」で決定（同じ所をもう一度なぞってもOK）'
        : 'ここに線をつなぎます。「確定」で決定（同じ所をもう一度なぞってもOK）'
      : editHint(ctl.game);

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
