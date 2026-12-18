import {
  addLimit,
  DIRS,
  EdgeIndex,
  edgesWithTurnEdits,
  inBounds,
  step,
  turnOrderFor,
  type Dir,
  type GameState,
  type PlayerId,
} from '@delipake/core';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GameController, Handover } from '../game/controller';
import { playerStyle } from '../theme';
import { AimStick, type DirAvailability } from './AimStick';
import { Board } from './Board';
import { Coach } from './Coach';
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
  const { names } = ctl;
  const nameOf = useCallback((id: PlayerId) => names.get(id) ?? playerStyle(id).name, [names]);
  const finished = game.phase === 'finished' && !executing;
  const aim = executing || finished ? null : ctl.aim;
  const showHandover = !!ctl.handover && !executing && !finished;
  const aimPlayer = aim?.player ?? null;
  const available = useMemo(() => availability(game, aimPlayer), [game, aimPlayer]);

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

/** 手番順の帯で、今のラウンドの後に何ラウンド先まで並べるか */
const LOOKAHEAD_ROUNDS = 3;

type TurnEntry =
  | { kind: 'turn'; key: string; id: PlayerId; now: boolean }
  | { kind: 'sep'; key: string; round: number; moving: boolean; last: boolean };

/**
 * 手番の予定表。今の人（交代の待機中は次の人）が一番左で、右へ番が来る順に、数ラウンド先まで並べる。
 * ラウンドの間には「/ 移動」の区切りを置き、誰の手番が終わると全員が進むかを示す。
 * 先のラウンドは今の配送状況から予想した順（座席順をラウンドごとに1つずらし、配送完了者を除く）。
 * 横にスクロールでき、今の人の札は左端に貼りついて見え続ける。並びが変わると各札が滑って移動する。
 */
const TurnOrderBar = memo(function TurnOrderBar(props: {
  game: GameState;
  executing: boolean;
  active: PlayerId | null;
  me: PlayerId | null;
  nameOf: (id: PlayerId) => string;
}) {
  const { game, executing, active, me, nameOf } = props;
  const entries = useMemo(() => {
    const delivered = new Set(game.deliveries.map((d) => d.player));
    const list: TurnEntry[] = [];
    const sep = (round: number, moving: boolean) =>
      list.push({ kind: 'sep', key: `sep-${round}`, round, moving, last: round >= game.config.maxRounds });
    // オンラインでは、全員が進んでいる間の盤面がすでに次のラウンドになっている
    if (executing && game.phase === 'edit') sep(game.round - 1, true);
    const lastRound = Math.min(game.config.maxRounds, game.round + LOOKAHEAD_ROUNDS);
    for (let r = game.round; r <= lastRound; r++) {
      const order =
        r === game.round
          ? game.phase === 'edit' ? game.turnOrder.slice(game.turnIndex) : []
          : turnOrderFor(game.players, delivered, r);
      for (const id of order) list.push({ kind: 'turn', key: `${r}-${id}`, id, now: !executing && list.length === 0 && id === active });
      sep(r, executing && r === game.round && game.phase !== 'edit');
    }
    return list;
  }, [game, executing, active]);

  const listRef = useRef<HTMLOListElement>(null);
  // スクロールしたときだけ、左端の札の左右に影を出して後ろへ流れる札を隠す
  const [scrolled, setScrolled] = useState(false);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const lastLeft = useRef(new Map<string, number>());
  const entriesKey = entries.map((e) => e.key).join(',');
  useLayoutEffect(() => {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const next = new Map<string, number>();
    for (const [key, el] of itemRefs.current) {
      // スクロール位置に左右されないよう、帯の中での位置で比べる
      const left = el.offsetLeft;
      next.set(key, left);
      const before = lastLeft.current.get(key);
      if (!reduce && before !== undefined && Math.abs(before - left) > 1 && !el.classList.contains('now')) {
        el.animate([{ transform: `translateX(${before - left}px)` }, { transform: 'translateX(0)' }], {
          duration: 380,
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        });
      }
    }
    lastLeft.current = next;
  }, [entriesKey]);
  const refFor = (key: string) => (el: HTMLLIElement | null) => {
    if (el) itemRefs.current.set(key, el);
    else itemRefs.current.delete(key);
  };
  const nameLabel = (id: PlayerId) => (id === me ? 'あなた' : nameOf(id));

  return (
    <ol
      ref={listRef}
      className={`turn-order ${scrolled ? 'scrolled' : ''}`}
      onScroll={(ev) => setScrolled(ev.currentTarget.scrollLeft > 2)}
      tabIndex={0}
      aria-label={`手番の予定（左から順に番が来ます。横にスクロールで${LOOKAHEAD_ROUNDS}ラウンド先まで）`}
    >
      {entries.map((e, i) => {
        if (e.kind === 'sep') {
          const prev = entries[i - 1];
          const by = prev?.kind === 'turn' ? `${nameLabel(prev.id)}の手番が終わると` : '';
          return (
            <li
              key={e.key}
              ref={refFor(e.key)}
              className={`round-sep ${e.moving ? 'moving' : ''}`}
              aria-label={
                e.moving
                  ? `ラウンド${e.round}：全員が1マス移動中`
                  : `${by}全員が1マス移動（ラウンド${e.round}${e.last ? '・最終' : ''}の終わり）`
              }
            >
              <span className="round-sep-slash" aria-hidden="true">/</span>
              <span className="round-sep-label" aria-hidden="true">{e.last ? '終了' : '移動'}</span>
              {!e.last && (
                <span className="round-sep-next" aria-hidden="true">
                  R{e.round + 1}
                </span>
              )}
            </li>
          );
        }
        const st = playerStyle(e.id);
        const mine = e.id === me;
        return (
          <li
            key={e.key}
            ref={refFor(e.key)}
            className={`${e.now ? 'now' : ''} ${mine ? 'mine' : ''}`}
            style={{ borderColor: e.now ? st.color : undefined, color: e.now ? st.color : undefined }}
            aria-current={e.now ? 'step' : undefined}
          >
            <svg viewBox="-24 -24 48 48" className="turn-order-sprite" aria-hidden="true">
              <PacketSprite tapeColor={st.color} pixel={3.5} />
            </svg>
            <span className="turn-order-symbol" style={{ color: st.color }}>{st.symbol}</span>
            <span className="turn-order-name">{nameLabel(e.id)}</span>
          </li>
        );
      })}
    </ol>
  );
});

/** 一時停止中：画面全体を覆い、再開するまで操作できないようにする */
function PauseOverlay({ onResume, onQuit }: { onResume: () => void; onQuit: () => void }) {
  return (
    <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="一時停止中">
      <div className="pause-card">
        <div className="pause-title">一時停止中</div>
        <p className="hint">残り時間・ボット・配送はすべて止まっています</p>
        <button className="primary big" onClick={onResume} autoFocus>
          ▶ 再開
        </button>
        <button onClick={onQuit}>タイトルへ</button>
      </div>
    </div>
  );
}

/** 残りがこれを切ると、時間のバーを赤く点滅させ、自分の手番なら端末を振動させる */
const WARN_MS = 5_000;

/**
 * 手番の残り時間。自分の手番ではスティックの横（スクロールせずに見える位置）に出す。
 * バーは幅ではなく transform で縮め、0.1秒ごとの更新でレイアウトの計算が起きないようにする。
 */
function TurnTimer({ remainingMs, turnMs, color }: { remainingMs: number; turnMs: number; color: string }) {
  const warn = remainingMs <= WARN_MS;
  return (
    <div className={`timer ${warn ? 'warn' : ''}`}>
      <div
        className="timer-fill"
        style={{ transform: `scaleX(${remainingMs / turnMs})`, background: warn ? '#f87171' : color }}
      />
      <span>{Math.ceil(remainingMs / 1000)}</span>
    </div>
  );
}

/** when が true になったとき、key ごとに1回だけ端末を振動させる（振動に対応しない端末では何もしない） */
function useBuzzOnce(when: boolean, key: string, pattern: number[]) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!when || done.current === key) return;
    done.current = key;
    navigator.vibrate?.(pattern);
  }, [when, key, pattern]);
}

const usedAny = (game: GameState) => game.turnEdits.adds.length > 0 || game.turnEdits.remove !== null;

/** 何もせずに手番を終えるボタンの文言。ためられるときは「＋1ためる」と添える */
function passLabel(game: GameState, player: PlayerId): string {
  const saved = game.savedAdds[player] ?? 0;
  return saved < game.config.maxSavedAdds ? 'パス（＋1ためる）' : 'パス';
}

/**
 * この手番の編集の枠：つなぐ（1 + ためた数）・切る1本。下書きに入れたものは「予定」にする。
 * ためた分があるときは「つなぐ 1/3」のように本数を出す。
 */
function EditSlots({ game, player }: { game: GameState; player: PlayerId }) {
  const { adds, remove } = game.turnEdits;
  const limit = addLimit(game, player);
  const addText =
    limit === 1 ? (adds.length ? '✓ つなぐ' : '＋ つなぐ') : `${adds.length >= limit ? '✓' : '＋'} つなぐ ${adds.length}/${limit}`;
  return (
    <div className="edit-slots" aria-label="この手番の編集">
      <span className={`${adds.length >= limit ? 'used' : ''} ${limit > 1 ? 'bonus' : ''}`}>{addText}</span>
      <span className={remove ? 'used' : ''}>{remove ? '✓ 切る' : '× 切る'}</span>
    </div>
  );
}

/** スティックに出す、パケットの今いる場所から見た各方向の状態 */
function availability(game: GameState, player: PlayerId | null): Record<Dir, DirAvailability> | null {
  const packet = player ? game.packets.find((p) => p.player === player) : undefined;
  if (!packet) return null;
  // この手番の下書き（つなぐ・切る）を反映した盤面で見る
  const edges = new EdgeIndex(edgesWithTurnEdits(game));
  const result = {} as Record<Dir, DirAvailability>;
  for (const d of DIRS) {
    const next = step(packet.position, d);
    result[d] = { inBounds: inBounds(game.config, next), open: edges.has(packet.position, next) };
  }
  return result;
}

/**
 * 交代の待機。画面は薄く覆われ（盤面は透けて見える）、画面上部のメッセージで何秒後に誰の番かを一目で示す。
 * スクロール位置に関係なく見えるよう、画面上部に固定する（スティックは隠さない）。
 */
function HandoverCard({ handover, name }: { handover: Handover; name: string }) {
  const st = playerStyle(handover.player);
  const sec = Math.ceil(handover.remainingMs / 1000);
  return (
    <div className="handover" role="status" aria-live="polite">
      <div className="handover-card" style={{ borderColor: st.color }}>
        <div className="handover-row">
          <div className="handover-count" aria-label={`${sec}秒後`}>{sec}</div>
          <div className="handover-text">
            <div className="handover-lead">{handover.isMe ? '秒後に開始' : '秒後に交代'}</div>
            {handover.isMe ? (
              <div className="handover-title" style={{ color: st.color }}>
                次はあなたの番です
              </div>
            ) : (
              <div className="handover-title">
                次は{' '}
                <span style={{ color: st.color }}>
                  {st.symbol} {name}
                </span>{' '}
                さんの番です
              </div>
            )}
          </div>
          {handover.skip && (
            <button className="primary" onClick={handover.skip}>
              すぐ始める
            </button>
          )}
        </div>
        <div className="handover-bar">
          <div
            className="handover-fill"
            style={{ transform: `scaleX(${handover.remainingMs / handover.totalMs})`, background: st.color }}
          />
        </div>
      </div>
    </div>
  );
}

function editHint(game: GameState): string {
  if (!usedAny(game)) return '点から隣の点へなぞると線をつなぎ、線をタップして「切る」で切ります（各1本まで。何もせずパスすると次はつなぐ＋1）。進む方向は下のスティックで';
  return '「手番終了」か時間切れで確定します。上の ↶ ↷ で戻す／進む';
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
      ? ctl.active === ctl.me
        ? 'あなたの手番'
        : `${nameOf(ctl.active)} の手番`
      : `${nameOf(ctl.active)} の手番`;
  const hint = ctl.handover
    ? ctl.handover.skip
      ? 'まもなく手番が始まります。待機中もスティックで進む方向を選べます'
      : 'まもなく手番が始まります'
    : !ctl.canEdit
    ? '考え中…'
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

const PlayerList = memo(function PlayerList(props: {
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
            <span className="pstatus">
              {(game.savedAdds[id] ?? 0) > 0 && (
                <span className="saved" title="パスでためた、つなぐ回数">＋{game.savedAdds[id]}</span>
              )}
              {disconnected.has(id) ? '切断中' : statusText[packet.status]}
            </span>
            <span className="porder">{order >= 0 ? `手番 ${order + 1}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
});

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
