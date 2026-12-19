import { checkpointsOf, nodeKey, stockAfter, trapOf, virusReach, type PlayerId, type RaceState } from '@delipake/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PauseOverlay } from '../components/game/PauseOverlay';
import { ResultPanel } from '../components/game/ResultPanel';
import { TurnTimer, WARN_MS } from '../components/game/TurnTimer';
import { feelTrapCaught, feelWarn } from '../feel/feel';
import { useBuildFeel, useExecutionFeel, useRouteFeel } from '../feel/useFeel';
import { playerStyle } from '../theme';
import { checkpointsOnRoute, draftTrap } from './draft';
import { RaceBoard, type RaceBoardMode } from './RaceBoard';
import type { RaceController } from './controller';

/** レース画面。badge はロゴの横に出す（オンライン対戦のルームコード） */
export function RaceScreen({ ctl, badge }: { ctl: RaceController; badge?: ReactNode }) {
  const { race, me, names } = ctl;
  const nameOf = useCallback((id: PlayerId) => names.get(id) ?? playerStyle(id).name, [names]);
  const executing = ctl.execution !== null;
  const finished = race.phase === 'finished' && !executing;
  const phase = executing ? 'execute' : race.phase;
  const mode: RaceBoardMode = ctl.finishedMe || ctl.pause?.paused ? 'view' : phase === 'build' ? 'build' : phase === 'route' ? 'route' : 'view';
  const color = playerStyle(me).color;

  // 自分のパケットが見える範囲から出そうになったら自動でスクロールする
  const myPos = ctl.packets.find((p) => p.player === me)?.position;
  const fx = myPos?.x ?? null;
  const fy = myPos?.y ?? null;
  const follow = useMemo(() => (fx !== null && fy !== null ? { x: fx, y: fy } : null), [fx, fy]);

  // 開始時の演出：ゴールまで流して見せてから戻る
  // （試合の最初の構築に入ったとき。再戦を含む）
  const [tourId, setTourId] = useState(0);
  const lastStep = useRef<string | null>(null);
  useEffect(() => {
    const step = `${race.turn}-${race.phase}`;
    if (step === '1-build' && lastStep.current !== step) setTourId((n) => n + 1);
    lastStep.current = step;
  }, [race.turn, race.phase]);
  const goal = checkpointsOf(race, me).at(-1)!;
  const tour = useMemo(
    () => (tourId > 0 && follow ? { id: tourId, goal, home: follow } : null),
    [tourId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const lowTime = mode !== 'view' && ctl.remainingMs !== null && ctl.remainingMs > 0 && ctl.remainingMs <= WARN_MS;
  useOnce(lowTime, `low-${race.turn}-${phase}`, feelWarn);

  // 手ざわり（効果音・触感）
  const stepKey = `${race.turn}-${phase}`;
  useBuildFeel(ctl.build, stepKey);
  useRouteFeel(race, me, ctl.route, stepKey);
  useExecutionFeel(race, me, ctl.packets, ctl.sprung, ctl.infected, executing ? `exec-${race.turn}` : null);
  // 自分の検問がウイルスを足止めしたら、ピコーン
  const myVirusCatches = ctl.virusTrapped.filter((o) => o === me).length;
  useOnce(myVirusCatches > 0, `vcatch-${race.turn}-${myVirusCatches}`, feelTrapCaught);
  // 危ない範囲（ルート決定中だけ）
  const danger = useMemo(() => (phase === 'route' ? virusReach(race) : null), [phase, race]);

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
    <div className="game race">
      <div className="head">
        <header className="topbar">
          <span className="logo">DELIPAKE</span>
          {badge}
          <span className="round compact" aria-label={`ターン ${race.turn}/${race.config.maxTurns}`}>
            T{race.turn}/{race.config.maxTurns}
          </span>
          {mode === 'build' && (
            <span className="history" role="group" aria-label="編集の履歴">
              <button disabled={!undo} onClick={() => undo?.()} title="元に戻す（Ctrl+Z）" aria-label="元に戻す">
                ↶<span className="history-text">戻す</span>
              </button>
              <button disabled={!redo} onClick={() => redo?.()} title="やり直す（Ctrl+Y）" aria-label="やり直す">
                ↷<span className="history-text">進む</span>
              </button>
            </span>
          )}
          {ctl.pause && !finished && (
            <button className="pause-btn" onClick={ctl.pause.toggle} title="一時停止" aria-label="一時停止">
              <span className="pause-icon" aria-hidden="true" />
              <span className="history-text">一時停止</span>
            </button>
          )}
        </header>
      </div>

      <div className="board-col">
        <div className="board-wrap">
          <RaceBoard
            race={race}
            packets={ctl.packets}
            me={me}
            mode={mode}
            build={phase === 'build' ? ctl.build : null}
            route={phase === 'build' ? null : executing ? (ctl.routes?.get(me) ?? null) : ctl.route}
            routes={ctl.routes}
            lost={phase === 'route' ? ctl.lost : null}
            traps={ctl.traps}
            viruses={ctl.viruses}
            danger={danger}
            infected={executing ? ctl.infected : []}
            onDraw={ctl.draw}
            onStroke={ctl.stroke}
            onStrokeEnd={ctl.strokeEnd}
            onRecycle={ctl.recycle}
            onRecycleAll={ctl.recycleAll}
            onCancelAdds={ctl.cancelAdds}
            onTrap={ctl.trap}
            onRoute={ctl.setRoute}
            follow={phase === 'route' ? null : follow}
            tour={tour}
          />
        </div>
        {!finished && <PhasePanel ctl={ctl} phase={phase} color={color} nameOf={nameOf} danger={danger} />}
      </div>

      {ctl.pause?.paused && !finished && <PauseOverlay onResume={ctl.pause.toggle} onQuit={ctl.quit} />}

      <aside className="side">
        {finished ? (
          <ResultPanel
            ranking={race.ranking ?? []}
            nameOf={nameOf}
            me={me}
            onRestart={ctl.restart}
            waitingText={ctl.waitingRestartText}
            onQuit={ctl.quit}
          />
        ) : (
          ctl.notice && <div className="message">{ctl.notice}</div>
        )}
      </aside>
    </div>
  );
}

/** 盤面の下：今のフェーズでできること・残り時間・ストック・ボタン */
function PhasePanel(props: {
  ctl: RaceController;
  phase: string;
  color: string;
  nameOf: (id: PlayerId) => string;
  /** ルート決定中の、ウイルスが届く範囲 */
  danger: ReadonlyMap<string, number> | null;
}) {
  const { ctl, phase, color, nameOf, danger } = props;
  const { race, me } = ctl;
  const timer = ctl.remainingMs !== null && <TurnTimer remainingMs={ctl.remainingMs} turnMs={ctl.phaseMs} color={color} />;

  if (ctl.finishedMe) {
    return (
      <div className="phase-panel">
        <p className="phase-title">ゴールしました！</p>
      </div>
    );
  }
  if (phase === 'execute') {
    return (
      <div className="phase-panel">
        <div className="phase-row">
          <p className="phase-title">実行</p>
          <span className="exec-count">
            {ctl.execution?.played ?? 0}/{ctl.execution?.total ?? 0} 歩
          </span>
        </div>
        {ctl.sprung.map((x) => (
          <p key={x.player} className="trap-note">
            {x.player === me
              ? `🛡 ${nameOf(x.owner)}の検問で足止め！`
              : x.owner === me
                ? `🛡 ${nameOf(x.player)}があなたの検問で足止め！`
                : `🛡 ${nameOf(x.player)}が${nameOf(x.owner)}の検問で足止め`}
          </p>
        ))}
        {ctl.virusTrapped.map((owner, i) => (
          <p key={`vt-${i}`} className="trap-note virus-note">
            {owner === me ? '🛡 あなたの検問がウイルスを足止め！' : `🛡 ${nameOf(owner)}の検問がウイルスを足止め`}
          </p>
        ))}
        {ctl.infected.map((id) => (
          <p key={`virus-${id}`} className="trap-note virus-note">
            {id === me ? '👾 ウイルスでデータ破損！ 最後の中継局から再送' : `👾 ${nameOf(id)}の荷物がウイルスで破損 → 再送`}
          </p>
        ))}
      </div>
    );
  }
  if (phase === 'build') {
    return (
      <div className="phase-panel">
        <div className="phase-row">
          <p className="phase-title">ルート構築</p>
          {timer}
        </div>
        <div className="build-status">
          <div className="build-group">
            <StockMeter race={race} me={me} ctl={ctl} />
            <RecycleAllButton race={race} me={me} ctl={ctl} />
          </div>
          <div className="build-group">
            <TrapRecycleButton ctl={ctl} />
            <TrapStatus ctl={ctl} />
          </div>
        </div>
        <button className="primary end-turn" onClick={ctl.ready} disabled={ctl.waiting}>
          {ctl.waiting ? 'ほかの人を待っています…' : '準備OK（締め切る）'}
        </button>
      </div>
    );
  }
  // ルート決定
  const steps = ctl.route.length - 1;
  const hits = checkpointsOnRoute(race, me, ctl.route);
  const goalIndex = checkpointsOf(race, me).length - 1;
  return (
    <div className="phase-panel">
      <div className="phase-row">
        <p className="phase-title">ルート決定</p>
        {timer}
      </div>
      {danger && (ctl.route ?? []).slice(1).some((p) => danger.has(nodeKey(p))) && (
        <p className="trap-note virus-note">👾 道が赤い範囲（ウイルスが2歩で届く所）を通っています。ぶつかるかもしれません</p>
      )}
      {ctl.lost.length > 0 && <p className="lost-note">♻ {ctl.lost.length} 本の線が持ち主に回収されました（赤い点線）</p>}
      <p className="route-info">
        {steps === 0 ? (
          '自分のコマから、線の上をなぞって道を描こう'
        ) : (
          <>
            <strong>{steps}</strong> 歩
            {hits.map((i) => (
              <span key={i} className="route-hit">{i === goalIndex ? 'GOAL！' : `地点${i + 1} ✓`}</span>
            ))}
          </>
        )}
      </p>
      <div className="phase-buttons">
        <button onClick={ctl.clearRoute} disabled={steps === 0}>
          けす
        </button>
        <button className="primary" onClick={ctl.decide} disabled={ctl.waiting}>
          {ctl.waiting ? '待っています…' : steps === 0 ? 'ここで待つ' : 'この道で決定'}
        </button>
      </div>
    </div>
  );
}

/** 線のストック：手持ち（明るい）・盤面に置いている（暗い）。下書きを反映して数える */
function StockMeter({ race, me, ctl }: { race: RaceState; me: PlayerId; ctl: RaceController }) {
  const total = race.config.stock;
  const hand = Math.max(0, Math.min(total, stockAfter(race, me, ctl.build)));
  const placed = total - hand;
  const color = playerStyle(me).color;
  return (
    <div className="stock" aria-label={`線の手持ち ${hand}本、盤面 ${placed}本`}>
      <span className="stock-pips" style={{ ['--pip' as string]: color }}>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`pip ${i < hand ? 'hand' : 'placed'}`} />
        ))}
      </span>
      <span className="stock-text">
        手持ち <strong>{hand}</strong>
      </span>
    </div>
  );
}

/** 線をすべて手持ちに戻す（つなぐ予定の線も、盤面の自分の線も） */
function RecycleAllButton({ race, me, ctl }: { race: RaceState; me: PlayerId; ctl: RaceController }) {
  const left = race.config.stock - stockAfter(race, me, ctl.build);
  return (
    <button type="button" className="build-tool" onClick={ctl.returnAll} disabled={left === 0}>
      ♻ 全部回収{left > 0 ? ` +${left}` : ''}
    </button>
  );
}

/** 仕掛けている（仕掛ける予定の）検問を回収する */
function TrapRecycleButton({ ctl }: { ctl: RaceController }) {
  const at = draftTrap(ctl.race, ctl.me, ctl.build);
  return (
    <button type="button" className="build-tool" onClick={() => at && ctl.trap(at)} disabled={!at}>
      🛡 検問を回収
    </button>
  );
}

/** トラップ：手持ち・仕掛け中（見えていない）・見つかった */
function TrapStatus({ ctl }: { ctl: RaceController }) {
  const at = draftTrap(ctl.race, ctl.me, ctl.build);
  const placed = trapOf(ctl.race, ctl.me);
  const found = !!placed && !!at && placed.revealed && placed.at.x === at.x && placed.at.y === at.y;
  const text = !at ? '手持ち' : found ? 'バレた' : '設置中';
  return (
    <span className={`trap-status ${!at ? 'hand' : found ? 'found' : 'set'}`} style={{ ['--trap' as string]: playerStyle(ctl.me).color }}>
      <span className="trap-icon" aria-hidden>!</span>
      検問 {text}
    </span>
  );
}

/** when が true になったとき、key ごとに1回だけ fn を呼ぶ */
function useOnce(when: boolean, key: string, fn: () => void) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!when || done.current === key) return;
    done.current = key;
    fn();
  }, [when, key, fn]);
}
