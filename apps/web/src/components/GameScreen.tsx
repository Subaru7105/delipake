import type { PlayerId } from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { availability } from '../game/aim';
import type { GameController } from '../game/controller';
import { usedAny } from '../game/draft';
import { useBuzzOnce } from '../game/useBuzzOnce';
import { playerStyle } from '../theme';
import { AimStick } from './AimStick';
import { Board } from './Board';
import { Coach } from './Coach';
import { EditSlots, passLabel } from './game/EditSlots';
import { HandoverCard } from './game/HandoverCard';
import { PauseOverlay } from './game/PauseOverlay';
import { PlayerList } from './game/PlayerList';
import { ResultPanel } from './game/ResultPanel';
import { TurnOrderBar } from './game/TurnOrderBar';
import { TurnPanel } from './game/TurnPanel';
import { TurnTimer, WARN_MS } from './game/TurnTimer';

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
  const { names } = ctl;
  const nameOf = useCallback((id: PlayerId) => names.get(id) ?? playerStyle(id).name, [names]);
  const finished = game.phase === 'finished' && !executing;
  const aim = executing || finished ? null : ctl.aim;
  const showHandover = !!ctl.handover && !executing && !finished;
  const aimPlayer = aim?.player ?? null;
  const available = useMemo(() => availability(game, aimPlayer), [game, aimPlayer]);
  // 盤面の矢印用（Board は memo なので、中身が同じなら同じオブジェクトを渡す）
  const aimDir = aim?.dir ?? null;
  const boardAim = useMemo(() => (aimPlayer && aimDir ? { player: aimPlayer, dir: aimDir } : null), [aimPlayer, aimDir]);
  // 横長の盤面では、自分のパケットが見える範囲から出そうになったら自動でスクロールする
  const myPos = ctl.me ? ctl.packets.find((p) => p.player === ctl.me)?.position : undefined;
  const followX = myPos?.x ?? null;
  const followY = myPos?.y ?? null;
  const follow = useMemo(() => (followX !== null && followY !== null ? { x: followX, y: followY } : null), [followX, followY]);

  // 開始時の演出：試合が始まったら（再戦を含む）、盤面を自分の宛先まで流して見せてから戻る
  const [tourId, setTourId] = useState(0);
  const lastRound = useRef<number | null>(null);
  useEffect(() => {
    const started = game.round === 1 && game.phase === 'edit' && lastRound.current !== 1;
    lastRound.current = game.round;
    if (started) setTourId((n) => n + 1);
  }, [game.round, game.phase]);
  const me = ctl.me;
  const goal = me ? game.servers.find((s) => s.kind === 'destination' && s.player === me)?.node : undefined;
  const tour = useMemo(
    () => (tourId > 0 && me && goal && follow ? { id: tourId, player: me, goal, home: follow } : null),
    [tourId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // 振動（対応端末のみ）：自分の番が来たとき、自分の手番の残りが少なくなったとき。それぞれ手番ごとに1回
  const turnKey = `${game.round}-${game.turnIndex}-${game.phase}`;
  const myHandover = !!ctl.handover?.isMe && !executing;
  const lowTime = ctl.canEdit && ctl.remainingMs !== null && ctl.remainingMs > 0 && ctl.remainingMs <= WARN_MS;
  useBuzzOnce(myHandover, `turn-${turnKey}`, [40, 60, 40]);
  useBuzzOnce(lowTime, `low-${turnKey}`, [120]);

  // キーボード：Ctrl+Z で元に戻す、Ctrl+Y（Ctrl+Shift+Z）でやり直す
  const { undo, redo } = ctl;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      const action = k === 'z' && !e.shiftKey ? undo : k === 'y' || (k === 'z' && e.shiftKey) ? redo : undefined;
      if (action === undefined) return;
      e.preventDefault();
      action?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  return (
    <div className="game">
      {/* ヘッダーと手番順は、スクロールしても画面上端に残す */}
      <div className="head">
      <header className="topbar">
        <span className="logo">DELIPAKE</span>
        {badge}
        {ctl.canEdit ? (
          <span className="history" role="group" aria-label="編集の履歴">
            <span className="round compact" aria-label={`ラウンド ${game.round}/${game.config.maxRounds}`}>
              R{game.round}/{game.config.maxRounds}
            </span>
            <button disabled={!undo} onClick={() => undo?.()} title="元に戻す（Ctrl+Z）" aria-label="元に戻す">
              ↶<span className="history-text">戻す</span>
            </button>
            <button disabled={!redo} onClick={() => redo?.()} title="やり直す（Ctrl+Y）" aria-label="やり直す">
              ↷<span className="history-text">進む</span>
            </button>
          </span>
        ) : (
          <span className="round">
            ROUND {game.round}/{game.config.maxRounds}
          </span>
        )}
        {/* CPU対戦は右上に一時停止（やめるときは一時停止画面の「タイトルへ」）。オンラインは「やめる」 */}
        {ctl.pause ? (
          !finished && (
            <button className="pause-btn" onClick={ctl.pause.toggle} title="一時停止" aria-label="一時停止">
              ⏸<span className="history-text">一時停止</span>
            </button>
          )
        ) : (
          <button className="ghost" onClick={ctl.quit}>やめる</button>
        )}
      </header>
      {!finished && (
        <TurnOrderBar game={game} executing={executing} active={ctl.active} me={ctl.me} nameOf={nameOf} />
      )}
      </div>

      <div className="board-col">
        <div className="board-wrap">
          <Board
            game={game}
            packets={ctl.packets}
            previews={ctl.previews}
            activePlayer={executing ? null : ctl.active}
            interactive={ctl.canEdit}
            onDraw={ctl.draw}
            onCut={ctl.cut}
            aim={boardAim}
            follow={follow}
            tour={tour}
          />
          {executing && (
            <div className="banner">
              配送中… {ctl.execution!.played}/{ctl.execution!.total}
            </div>
          )}
        </div>
        {/* 初めての人への操作の案内（盤面を隠さないよう、盤面とスティックの間に出す） */}
        {!finished && <Coach game={game} me={ctl.me} canEdit={ctl.canEdit} />}
        {!finished && (
          <AimStick
            aim={aim}
            available={available}
            controls={
              ctl.canEdit ? (
                <>
                  {ctl.remainingMs !== null && (
                    <TurnTimer remainingMs={ctl.remainingMs} turnMs={ctl.turnMs} color={activeStyle.color} />
                  )}
                  <EditSlots game={game} player={ctl.active!} />
                  <button className={`end-turn ${usedAny(game) ? 'primary' : ''}`} onClick={ctl.pass}>
                    {usedAny(game) ? '手番終了（確定）' : passLabel(game, ctl.active!)}
                  </button>
                </>
              ) : undefined
            }
          />
        )}
      </div>

      {/* 交代の待機：画面全体を薄く覆う（スティックと待機カードはその上に出す） */}
      {showHandover && <div className="handover-veil" aria-hidden="true" />}
      {showHandover && <HandoverCard handover={ctl.handover!} name={nameOf(ctl.handover!.player)} />}

      {ctl.pause?.paused && !finished && <PauseOverlay onResume={ctl.pause.toggle} onQuit={ctl.quit} />}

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

            {!ctl.canEdit && ctl.remainingMs !== null && !executing && !ctl.handover && (
              <TurnTimer remainingMs={ctl.remainingMs} turnMs={ctl.turnMs} color={activeStyle.color} />
            )}

            {ctl.message && <div className="message">{ctl.message}</div>}

            <PlayerList game={game} nameOf={nameOf} me={ctl.me} disconnected={ctl.disconnected} />
          </>
        )}
      </aside>
    </div>
  );
}
