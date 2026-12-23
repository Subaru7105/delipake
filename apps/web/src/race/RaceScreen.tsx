import { checkpointsOf, EMPTY_BUILD, hasSignature, isSigner, nodeKey, stockAfter, virusReach, type PlayerId, type Point, type RaceState } from '@delipake/core';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ConfirmButton } from '../components/game/ConfirmButton';
import { SignatureIcon, VpnIcon } from '../components/ItemPicker';
import { PauseOverlay } from '../components/game/PauseOverlay';
import { FeelToggles } from '../feel/FeelToggles';
import { reloadPage, useNoPullToRefresh } from '../components/pageReload';
import { ResultPanel } from '../components/game/ResultPanel';
import { TurnTimer, WARN_MS } from '../components/game/TurnTimer';
import { feelExpress, feelShield, feelTrapCaught, feelWarn } from '../feel/feel';
import { useBuildFeel, useExecutionFeel, useRouteFeel } from '../feel/useFeel';
import { useBattleMusic, useFinaleMusic } from '../feel/music';
import { playerStyle } from '../theme';
import { checkpointsOnRoute, draftTrap, planToNextCheckpoint, vpnStatus } from './draft';
import { RaceBoard, type Mood, type RaceBoardMode } from './RaceBoard';
import { PracticeCoach, PracticeRules, practiceHint, practiceStep } from './PracticeCoach';
import type { RaceController } from './controller';
import { useReplayRecorder } from './replaySave';
import { useBoardEvents } from './useBoardEvents';
import type { BoardEventKind } from './commentary';

/** 実行が終わったとき、自分のコマから「次の地点まであと何本・何歩」の吹き出しを出しておく時間（遊びながら調整する） */
export const PLAN_NOTE_MS = 2000;
/** 実行が終わったあとも、気分の吹き出し（♪・もやもや）を出しておく時間。自分の吹き出しが消えてから、上の目安を出す */
export const MOOD_AFTER_MS = 1400;

/**
 * 実行中の各コマの気分。道を最後まで（またはゴールまで）進めたら happy、
 * 検問・ウイルス・盾で途中で止められたら grumpy。まだ動いている人と、動かない（その場で待つ）人は出さない
 */
export function executionMoods(
  packets: readonly { readonly player: PlayerId; readonly position: Point; readonly finished: boolean; readonly trapped?: boolean }[],
  routes: ReadonlyMap<PlayerId, readonly Point[]> | null,
  stopped: readonly PlayerId[],
): Map<PlayerId, Mood> {
  const moods = new Map<PlayerId, Mood>();
  if (!routes) return moods;
  for (const p of packets) {
    const route = routes.get(p.player);
    if (!route || route.length < 2) continue;
    const end = route.at(-1)!;
    if (p.trapped || stopped.includes(p.player)) moods.set(p.player, 'grumpy');
    else if (p.finished || (p.position.x === end.x && p.position.y === end.y)) moods.set(p.player, 'happy');
  }
  return moods;
}

/** レース画面（CPU対戦・オンライン対戦で共通） */
export function RaceScreen({ ctl }: { ctl: RaceController }) {
  const { race, me, names } = ctl;
  useReplayRecorder(ctl);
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

  // 実行中、道どおり進めた人には ♪、途中で止められた人にはもやもやを出す。実行が終わっても少しだけ残す
  const liveMoods = useMemo(
    () => (executing ? executionMoods(ctl.packets, ctl.routes, [...ctl.infected, ...ctl.shielded]) : null),
    [executing, ctl.packets, ctl.routes, ctl.infected, ctl.shielded],
  );
  const lastMoods = useRef<ReadonlyMap<PlayerId, Mood> | null>(null);
  if (liveMoods) lastMoods.current = liveMoods;
  const [afterMoods, setAfterMoods] = useState<ReadonlyMap<PlayerId, Mood> | null>(null);
  useEffect(() => {
    if (!afterMoods) return;
    const t = window.setTimeout(() => setAfterMoods(null), MOOD_AFTER_MS);
    return () => window.clearTimeout(t);
  }, [afterMoods]);

  // 実行が終わって次の構築に入ったら、自分のコマから次の地点までの目安を少しだけ出す
  // （自分の気分の吹き出しが出ているときは、それが消えてから）
  const [planNote, setPlanNote] = useState<{ id: number; text: string; ms: number } | null>(null);
  const noteId = useRef(0);
  const wasExecuting = useRef(executing);
  const noteTimer = useRef<number | null>(null);
  useEffect(() => {
    const ended = wasExecuting.current && !executing;
    wasExecuting.current = executing;
    if (!ended) return;
    const moods = lastMoods.current;
    lastMoods.current = null;
    setAfterMoods(moods && moods.size > 0 ? moods : null);
    if (race.phase !== 'build') return;
    const plan = planToNextCheckpoint(race, me, EMPTY_BUILD);
    if (!plan) return;
    noteId.current += 1;
    const text = plan.missing === 0 ? `${plan.label}まで つながっている・${plan.steps}歩` : `${plan.label}まで あと${plan.missing}本・${plan.steps}歩`;
    const note = { id: noteId.current, text, ms: PLAN_NOTE_MS };
    if (moods?.has(me)) noteTimer.current = window.setTimeout(() => setPlanNote(note), MOOD_AFTER_MS);
    else setPlanNote(note);
  }, [executing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => {
    if (noteTimer.current !== null) window.clearTimeout(noteTimer.current);
  }, []);
  useEffect(() => {
    if (!planNote) return;
    const t = window.setTimeout(() => setPlanNote(null), planNote.ms);
    return () => window.clearTimeout(t);
  }, [planNote]);

  // 試合の途中で退出する確認（オンライン対戦）
  const [leaving, setLeaving] = useState(false);
  // 練習試合（チュートリアル）：いまの課題と、くわしいルールの表示
  const coachStep = finished ? null : practiceStep(ctl, phase);
  const coachHint = useMemo(() => practiceHint(ctl, coachStep), [race, coachStep]); // eslint-disable-line react-hooks/exhaustive-deps
  const [rulesOpen, setRulesOpen] = useState(false);
  // ゴールした後：観戦を続けるか、退出するか。ゴールした実行の演出が終わったら聞き、選ぶまで出しておく
  // （ほかの人の実行が始まっても消さない。再戦などでゴール前に戻ったら、また聞く）
  const [afterGoal, setAfterGoal] = useState<'none' | 'ask' | 'watch'>('none');
  useEffect(() => {
    if (!ctl.finishedMe) setAfterGoal('none');
    else if (!executing) setAfterGoal((v) => (v === 'none' ? 'ask' : v));
  }, [ctl.finishedMe, executing]);
  // ゴールした後の退出：オンライン対戦は席を抜ける（順位はもう決まっている）、CPU対戦は対戦を終える
  const exitAfterGoal = ctl.leave ?? ctl.end ?? ctl.quit;
  const askAfterGoal = afterGoal === 'ask' && !finished && !ctl.pause?.paused;
  // 試合中は「引っぱって更新」を止める（代わりに上部バーの再読み込みボタンで、確認せずに読み込み直す）
  useNoPullToRefresh();
  // 試合が始まったら、ページの一番上（上部バー）から表示する。
  // オンライン対戦は待合室と同じ画面のまま切り替わるので、待合室で下の「対戦開始」へスクロールした位置が残ってしまう。
  // 新しいブラウザの scrollTo は Promise を返すので、矢印関数の省略形で書かない
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const lowTime = mode !== 'view' && ctl.remainingMs !== null && ctl.remainingMs > 0 && ctl.remainingMs <= WARN_MS;
  useOnce(lowTime, `low-${race.turn}-${phase}`, feelWarn);

  // BGM：対戦中だけ流す（試合が終わったら・一時停止中は止める）
  useBattleMusic(!finished && !ctl.pause?.paused);
  // 試合が終わったら、フィナーレを1回（1位は明るいファンファーレ）
  useFinaleMusic(finished, !!race.ranking?.[0]?.includes(me));

  // 実況と盤面の演出：実行の歩みで起きた出来事を、盤面の隅の吹き出しと、起きた点の輪で見せる。
  // 自分が関わる出来事は、盤面が小さく跳ねてアイテムの色で一瞬光る（動きを減らす設定では出さない）
  const boardEvents = useBoardEvents(ctl.record, ctl.execution?.played ?? null, me, nameOf);
  const wrapRef = useRef<HTMLDivElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = boardEvents.hit;
    if (!h || prefersReducedMotion()) return;
    const wrap = wrapRef.current;
    const flash = flashRef.current;
    if (wrap && typeof wrap.animate === 'function') {
      wrap.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.02)', offset: 0.35 }, { transform: 'scale(1)' }], { duration: 450, easing: 'ease-out' });
    }
    if (flash && typeof flash.animate === 'function') {
      flash.style.background = EVENT_COLORS[h.kind];
      flash.animate([{ opacity: 0.26 }, { opacity: 0 }], { duration: 480, easing: 'ease-out' });
    }
  }, [boardEvents.hit]);

  // 手ざわり（効果音・触感）
  const stepKey = `${race.turn}-${phase}`;
  useBuildFeel(ctl.build, stepKey);
  useRouteFeel(race, me, ctl.route, stepKey);
  useExecutionFeel(race, me, ctl.packets, ctl.sprung, ctl.infected, ctl.shielded, executing ? `exec-${race.turn}` : null);
  // 自分の検問がウイルスを足止めしたら、ピコーン
  const myVirusCatches = ctl.virusTrapped.filter((o) => o === me).length;
  useOnce(myVirusCatches > 0, `vcatch-${race.turn}-${myVirusCatches}`, feelTrapCaught);
  // 自分が電子署名で検問を素通りしたら、盾と同じ澄んだ音
  useOnce(ctl.signed.some((s) => s.player === me), `signed-${race.turn}`, feelShield);
  // 自分が VPN の線に乗ったら、特急の音（そのターンに1回）
  useOnce(ctl.express.includes(me), `express-${race.turn}`, feelExpress);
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
          <button className="reload-btn" onClick={reloadPage} title="画面を再読み込み" aria-label="画面を再読み込み">
            <ReloadIcon />
          </button>
          {ctl.leave && !ctl.pause && !finished && (
            <button
              className="leave-btn"
              onClick={() => (ctl.finishedMe ? exitAfterGoal() : setLeaving(true))}
              title="試合から退出"
              aria-label="試合から退出"
            >
              退出
            </button>
          )}
          {ctl.practice && !finished && (
            <>
              <button className="leave-btn" onClick={() => setRulesOpen(true)} title="くわしいルール" aria-label="くわしいルール">
                ？
              </button>
              <button className="leave-btn" onClick={ctl.quit} title="練習を終える" aria-label="練習を終える">
                おわる
              </button>
            </>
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
        <PracticeCoach step={coachStep} onRules={() => setRulesOpen(true)} onEnd={ctl.quit} />
        <div className="board-wrap" ref={wrapRef}>
          <RaceBoard
            race={race}
            packets={ctl.packets}
            me={me}
            mode={mode}
            build={phase === 'build' ? ctl.build : null}
            route={phase === 'build' ? null : executing ? (ctl.routes?.get(me) ?? null) : ctl.route}
            routes={ctl.routes}
            traps={ctl.traps}
            viruses={ctl.viruses}
            danger={danger}
            infected={executing ? ctl.infected : []}
            shields={ctl.shields}
            shielded={executing ? ctl.shielded : []}
            signatures={ctl.signatures}
            vpns={ctl.vpns}
            express={executing ? ctl.express : []}
            signed={executing ? ctl.signed.map((s) => s.player) : []}
            cpu={ctl.cpu ?? []}
            offline={ctl.offline ?? []}
            onDraw={ctl.draw}
            onStroke={ctl.stroke}
            onStrokeEnd={ctl.strokeEnd}
            onCancelAdds={ctl.cancelAdds}
            onTrap={ctl.trap}
            onRoute={ctl.setRoute}
            // ゴールした後は、観戦しやすいように自分のコマへ追いかけない
            follow={phase === 'route' || ctl.finishedMe ? null : follow}
            tour={tour}
            packetNote={phase === 'build' ? planNote : null}
            moods={liveMoods ?? afterMoods}
            hint={coachHint}
            pings={boardEvents.pings}
          />
          <div className="board-flash" ref={flashRef} aria-hidden="true" />
          {boardEvents.comments.length > 0 && (
            <div className="commentary" role="status" aria-live="polite">
              {boardEvents.comments.map((c) => (
                <p key={c.id} className={`comment ev-${c.kind} ${c.mine ? 'mine' : ''}`}>
                  <span className="comment-mic" aria-hidden="true">
                    🎙
                  </span>
                  {c.text}
                </p>
              ))}
            </div>
          )}
        </div>
        {!finished &&
          (ctl.offline ?? []).filter((id) => id !== me).map((id) => (
            <p key={`cpu-${id}`} className="cpu-note" role="status">
              🤖 {nameOf(id)}
              {ctl.left?.includes(id)
                ? 'が退出したので、試合の最後までCPUが代わりに操作します'
                : 'の回線が切れたので、CPUが代わりに操作しています（戻ってきたら本人に戻ります）'}
            </p>
          ))}
        {!finished && <PhasePanel ctl={ctl} phase={phase} color={color} nameOf={nameOf} danger={danger} onExit={exitAfterGoal} />}
      </div>

      {askAfterGoal && (
        <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="ゴール後の選択">
          <div className="pause-card">
            <div className="pause-title">ゴール！</div>
            <p className="hint">
              あなたの順位はもう決まっています。ほかの人がゴールするまで観戦するか、退出するか選んでください。
              {ctl.leave ? '退出しても、経験値は試合が終わったときに加わります。' : '退出すると、この対戦は終わります。'}
            </p>
            <button className="primary big" onClick={() => setAfterGoal('watch')} autoFocus>
              観戦する
            </button>
            <button onClick={exitAfterGoal}>退出する</button>
          </div>
        </div>
      )}
      {rulesOpen && <PracticeRules onClose={() => setRulesOpen(false)} />}
      {ctl.pause?.paused && !finished && <PauseOverlay onResume={ctl.pause.toggle} onQuit={ctl.quit} onEnd={ctl.end} />}
      {leaving && ctl.leave && !finished && (
        <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="退出の確認">
          <div className="pause-card">
            <div className="pause-title">退出しますか？</div>
            <p className="hint">あなたの席は、試合の最後までCPUが代わりに操作します。この試合には戻れません。</p>
            <button className="primary big" onClick={() => setLeaving(false)} autoFocus>
              続ける
            </button>
            {/* オンライン対戦には一時停止がないので、効果音・振動の切り替えはここに置く */}
            <FeelToggles />
            <button onClick={ctl.leave}>退出する</button>
          </div>
        </div>
      )}

      <aside className="side">
        {finished ? (
          <ResultPanel
            ranking={race.ranking ?? []}
            nameOf={nameOf}
            me={me}
            onRestart={ctl.restart}
            waitingText={ctl.waitingRestartText}
            reward={ctl.reward ?? null}
            closesAt={ctl.roomClosesAt ?? null}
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
  /** ゴールした後に退出する */
  onExit: () => void;
}) {
  const { ctl, phase, color, nameOf, danger } = props;
  const { race, me } = ctl;
  const timer = ctl.remainingMs !== null && <TurnTimer remainingMs={ctl.remainingMs} turnMs={ctl.phaseMs} color={color} />;

  if (ctl.finishedMe) {
    return (
      <div className="phase-panel">
        <p className="phase-title">ゴールしました！ 観戦中</p>
        <p className="hint">盤面は自分のコマを追いかけません。左右にスクロールして見られます。</p>
        <button onClick={props.onExit}>退出する</button>
      </div>
    );
  }
  if (phase === 'execute') {
    return (
      <div className="phase-panel tone-execute">
        <div className="phase-row">
          <PhaseSteps now="execute" />
          <span className="exec-count">
            {ctl.execution?.played ?? 0}/{ctl.execution?.total ?? 0} 歩
          </span>
        </div>
        {ctl.sprung.map((x) => (
          <p key={x.player} className="trap-note">
            {x.player === me
              ? `🛡 ${nameOf(x.owner)}の検問で足止め！ 代わりに盾をもらった`
              : x.owner === me
                ? `🛡 ${nameOf(x.player)}があなたの検問で足止め！（盾を獲得）`
                : `🛡 ${nameOf(x.player)}が${nameOf(x.owner)}の検問で足止め（盾を獲得）`}
          </p>
        ))}
        {ctl.express.includes(me) && <p className="trap-note vpn-note"><VpnIcon /> VPN で特急！ 検問も止められない</p>}
        {ctl.signed.map((x) => (
          <p key={`signed-${x.player}`} className="trap-note signature-note">
            <SignatureIcon />{' '}
            {x.player === me
              ? `電子署名で${nameOf(x.owner)}の検問を素通り！（このターンは道の最後の1歩を進めない）`
              : x.owner === me
                ? `${nameOf(x.player)}が電子署名であなたの検問を素通り`
                : `${nameOf(x.player)}が電子署名で${nameOf(x.owner)}の検問を素通り`}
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
        {ctl.shielded.map((id) => (
          <p key={`shield-${id}`} className="trap-note shield-note">
            {id === me ? '✨ 盾でウイルスをはじいた！ 再送なし（このターンはここで停止）' : `✨ ${nameOf(id)}が盾でウイルスをはじいた`}
          </p>
        ))}
      </div>
    );
  }
  if (phase === 'build') {
    return (
      <div className="phase-panel tone-build">
        <div className="phase-row">
          <PhaseSteps now="build" />
          {timer}
        </div>
        <div className="build-status">
          <StockMeter race={race} me={me} ctl={ctl} />
          <TrapStatus ctl={ctl} />
        </div>
        {/* 押し間違えると構築がそこで終わるので、押してから数秒は取り消せるようにする */}
        <ConfirmButton
          className="primary end-turn"
          label={ctl.waiting ? 'ほかの人を待っています…' : '準備OK（締め切る）'}
          pendingLabel={(s) => `キャンセル（${s}秒後に締め切り）`}
          onConfirm={ctl.ready}
          disabled={ctl.waiting}
        />
      </div>
    );
  }
  // ルート決定
  const steps = ctl.route.length - 1;
  const hits = checkpointsOnRoute(race, me, ctl.route);
  const goalIndex = checkpointsOf(race, me).length - 1;
  return (
    <div className="phase-panel tone-route">
      <div className="phase-row">
        <PhaseSteps now="route" />
        {timer}
      </div>
      {danger && (ctl.route ?? []).slice(1).some((p) => danger.has(nodeKey(p))) && (
        <p className="trap-note virus-note">👾 道が赤い範囲（ウイルスが3歩で届く所）を通っています。ぶつかるかもしれません</p>
      )}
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

type StepId = 'build' | 'route' | 'execute';
const STEPS: readonly { id: StepId; full: string; short: string }[] = [
  { id: 'build', full: 'ルート構築', short: '構築' },
  { id: 'route', full: 'ルート決定', short: '決定' },
  { id: 'execute', full: '実行', short: '実行' },
];

/**
 * ターンの流れ（① 構築 → ② 決定 → ③ 実行）の目印。今の段階だけ、段階の色で光らせて正式な名前を出す。
 * 色は段階ごとに決まっていて（構築 青・決定 橙・実行 紫）、枠線も同じ色に染める。
 * プレイヤーの色（水色・桃・黄・緑）や警告の赤と重ならない色を選び、番号でも区別できるようにしている。
 */
function PhaseSteps({ now }: { now: StepId }) {
  const at = STEPS.findIndex((x) => x.id === now);
  return (
    <ol className="phase-steps" aria-label={`ターンの流れ：今は${STEPS[at]!.full}`}>
      {STEPS.map((x, i) => (
        <li key={x.id} className={`step-${x.id} ${i === at ? 'now' : i < at ? 'past' : 'next'}`} aria-current={i === at ? 'step' : undefined}>
          <span className="step-no">{i + 1}</span>
          {i === at ? x.full : x.short}
        </li>
      ))}
    </ol>
  );
}

/**
 * 線のストック：手持ち（明るい）・盤面に置いている（暗い）。下書きを反映して数える。
 * つなぐ予定の線があれば、メーターに「↺ 全部やめる」を薄く重ね、押すと全部取りやめて手持ちに戻す。
 */
function StockMeter({ race, me, ctl }: { race: RaceState; me: PlayerId; ctl: RaceController }) {
  const total = race.config.stock;
  const hand = Math.max(0, Math.min(total, stockAfter(race, me, ctl.build)));
  const placed = total - hand;
  const style = { ['--pip' as string]: playerStyle(me).color };
  const pips = Array.from({ length: total }, (_, i) => <span key={i} className={`pip ${i < hand ? 'hand' : 'placed'}`} />);
  return (
    <div className="stock" aria-label={`線の手持ち ${hand}本、盤面 ${placed}本`}>
      {placed > 0 ? (
        <button
          type="button"
          className="stock-pips recall"
          style={style}
          onClick={ctl.cancelAdds}
          aria-label={`つなぐ線を全部やめる（${placed}本を手持ちに戻す）`}
          title="つなぐ線を全部やめる"
        >
          {pips}
          <span className="recall-label" aria-hidden>↺ 全部やめる</span>
        </button>
      ) : (
        <span className="stock-pips" style={style}>
          {pips}
        </span>
      )}
      <span className="stock-text">
        手持ち <strong>{hand}</strong>
      </span>
    </div>
  );
}

/**
 * トラップ：手持ちなら「検問 手持ち」の表示。仕掛けたら（下書きを含む）「検問を片づける」のボタンに変わり、押すと片づける。
 * （検問は毎ターン自動で回収されるので、構築中に見つかった検問が残っていることはない）
 */
function TrapStatus({ ctl }: { ctl: RaceController }) {
  // アイテムに電子署名を選んだ人は、検問の代わりに署名が残っているかを出す
  // VPN を選んだ人は、検問の代わりに VPN のボタン（1試合1回。押すと、このターンにつなぐ線がすべて自分専用になる）
  const vpn = vpnStatus(ctl.race, ctl.me, ctl.build);
  if (vpn) {
    if (!vpn.left) {
      return (
        <span className="trap-status vpn-status spent" title="VPN は1試合に1回だけ">
          <VpnIcon /> VPN 使用済み
        </span>
      );
    }
    return (
      <button
        type="button"
        className={`trap-status vpn-btn ${vpn.on ? 'on' : ''}`}
        aria-pressed={vpn.on}
        onClick={ctl.toggleVpn}
        title="このターンにつなぐ線と、なぞった白い初期線が自分専用になる（1試合1回）"
      >
        <VpnIcon /> {vpn.on ? 'VPN オン' : 'VPN'}
      </button>
    );
  }
  if (isSigner(ctl.race, ctl.me)) {
    const left = hasSignature(ctl.race, ctl.me);
    return (
      <span className={`trap-status signature-status ${left ? 'hand' : 'spent'}`} title="ほかの人の検問を1回だけ素通りできる（そのターンは道の最後の1歩を進めない）">
        <span className="signature-icon" aria-hidden>
          <SignatureIcon />
        </span>
        {left ? '電子署名 あり' : '電子署名 使用済み'}
      </span>
    );
  }
  const at = draftTrap(ctl.race, ctl.me, ctl.build);
  const style = { ['--trap' as string]: playerStyle(ctl.me).color };
  const icon = <span className="trap-icon" aria-hidden>!</span>;
  if (!at) {
    return (
      <span className="trap-status hand" style={style}>
        {icon}
        検問 手持ち
      </span>
    );
  }
  return (
    <button
      type="button"
      className="trap-status recall set"
      style={style}
      onClick={() => ctl.trap(at)}
      aria-label="検問を片づける"
    >
      {icon}
      検問を片づける
    </button>
  );
}

/** when が true になったとき、key ごとに1回だけ fn を呼ぶ */
/** 出来事の色（アイテムの色に合わせる。光の演出に使う。輪と吹き出しは styles.css の ev-* と同じ色） */
const EVENT_COLORS: Record<BoardEventKind, string> = {
  trap: '#22d3ee',
  virusTrap: '#22d3ee',
  signature: '#c4b5fd',
  vpn: '#fbbf24',
  shield: '#67e8f9',
  virus: '#ff3b6b',
  goal: '#4ade80',
};

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function useOnce(when: boolean, key: string, fn: () => void) {
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!when || done.current === key) return;
    done.current = key;
    fn();
  }, [when, key, fn]);
}

/** 再読み込みの印（丸い矢印）。絵文字だと端末によって見た目が変わるので線で描く */
function ReloadIcon() {
  return (
    <svg className="reload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v5h-5" />
    </svg>
  );
}
