import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { FeelToggles } from './feel/FeelToggles';
import { PacketSprite } from './components/PacketSprite';
import { ONLINE_ENABLED } from './config';
import { markTutorialSeen, tutorialSeen } from './game/tutorial';
import { loadSession } from './online/connection';
import { OnlineScreen } from './online/OnlineScreen';
import { PLAYER_STYLES } from './theme';
import { RaceScreen } from './race/RaceScreen';
import { BUILD_MS, ROUTE_MS, useRaceGame } from './race/useRaceGame';
import { loadCpuGame, type CpuSave } from './race/cpuSave';

type Mode = 'title' | 'tutorial' | 'cpu' | 'online';

/** 遊び方の図解（チュートリアル）は開いたときに読み込む（最初の表示を軽くする） */
const RulesGuide = lazy(() => import('./components/RulesGuide').then((m) => ({ default: m.RulesGuide })));

const inviteCode = (): string => new URLSearchParams(location.search).get('room')?.toUpperCase() ?? '';

export function App() {
  // 招待リンクから来た場合や、オンライン対戦中にリロードした場合はオンライン画面から始める。
  // それ以外で初めて開いたときは、チュートリアルから始める
  const [mode, setMode] = useState<Mode>(() =>
    ONLINE_ENABLED && (inviteCode() || loadSession()) ? 'online' : tutorialSeen() ? 'title' : 'tutorial',
  );
  const cpu = useRaceGame();
  // 画面が切り替わったら、一番上から表示する（前の画面のスクロール位置を持ち越さない）。
  // 新しいブラウザの scrollTo は Promise を返すので、矢印関数の省略形で書かない（後片付けの関数と取り違えて落ちる）
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [mode]);

  const backToTitle = () => {
    history.replaceState(null, '', location.pathname);
    setMode('title');
  };

  if (mode === 'tutorial') {
    return (
      <TutorialScreen
        onClose={() => {
          markTutorialSeen();
          setMode('title');
        }}
      />
    );
  }
  if (mode === 'online' && ONLINE_ENABLED) return <OnlineScreen initialCode={inviteCode()} onBack={backToTitle} />;
  if (mode === 'cpu' && cpu.controller) {
    return <RaceScreen ctl={{ ...cpu.controller, quit: () => { cpu.controller?.quit(); setMode('title'); } }} />;
  }

  return (
    <TitleScreen
      onCpu={(players, timer) => {
        cpu.start(players, timer);
        setMode('cpu');
      }}
      onContinue={(save) => {
        cpu.resume(save);
        setMode('cpu');
      }}
      onOnline={() => setMode('online')}
      onTutorial={() => setMode('tutorial')}
    />
  );
}

/** チュートリアル：遊び方のカードを1枚目から順にめくり、最後に「はじめる」でタイトルへ。初回はスキップもできる */
function TutorialScreen({ onClose }: { onClose: () => void }) {
  const [first] = useState(() => !tutorialSeen());
  return (
    <div className="setup tutorial">
      <header className="tutorial-head">
        <h1 className="title small">{first ? 'ようこそ！' : 'チュートリアル'}</h1>
        <button className="ghost" onClick={onClose}>
          {first ? 'スキップ' : 'とじる'}
        </button>
      </header>
      <p className="hint">
        {first ? 'まずは遊び方を見てみよう。' : ''}→ でめくれます。「✋ やってみる」で実際にさわって試せます。
      </p>
      <Suspense fallback={<p className="hint">読み込み中…</p>}>
        <RulesGuide onFinish={onClose} />
      </Suspense>
    </div>
  );
}

function TitleScreen(props: {
  onCpu: (players: number, timer: boolean) => void;
  onContinue: (save: CpuSave) => void;
  onOnline: () => void;
  onTutorial: () => void;
}) {
  const [players, setPlayers] = useState(4);
  const [timer, setTimer] = useState(true);
  // 途中のCPU対戦があれば、いちばん上に「続きから」を出す（うっかり再読み込みしても戻れる）
  const [save] = useState(loadCpuGame);
  return (
    <div className="setup">
      <h1 className="title">DELIPAKE</h1>
      <p className="tagline">データをつなげ、届けろ。</p>
      <div className="mascots">
        {PLAYER_STYLES.map((p) => (
          <svg key={p.id} viewBox="-24 -24 48 48">
            <PacketSprite tapeColor={p.color} pixel={3.5} />
          </svg>
        ))}
      </div>

      {save && (
        <button className="primary big continue-btn" onClick={() => props.onContinue(save)}>
          ▶ 続きから
          <small>
            CPU対戦 {save.race.players.length}人・ターン {save.race.turn}/{save.race.config.maxTurns}
          </small>
        </button>
      )}

      <button className="big tutorial-btn" onClick={props.onTutorial}>
        <span aria-hidden="true">📖</span> チュートリアル
        <small>遊び方を図解で見る</small>
      </button>

      {ONLINE_ENABLED ? (
        <button className="primary big" onClick={props.onOnline}>
          オンライン対戦
        </button>
      ) : (
        <p className="notice">オンライン対戦は準備中です。CPU対戦で遊べます。</p>
      )}

      <fieldset>
        <legend>CPU対戦（あなた以外はボットが操作）</legend>
        <div className="segmented">
          {[2, 3, 4].map((n) => (
            <button key={n} className={n === players ? 'on' : ''} onClick={() => setPlayers(n)}>
              {n}人
            </button>
          ))}
        </div>
        <p className="hint">あなた＋ボット{players - 1}人</p>
        <label className="toggle">
          <input type="checkbox" checked={timer} onChange={(e) => setTimer(e.target.checked)} />
          制限時間あり（構築{BUILD_MS / 1000}秒・ルート{ROUTE_MS / 1000}秒）
        </label>
        <button className="big" onClick={() => props.onCpu(players, timer)}>
          CPUと対戦
        </button>
      </fieldset>

      <FeelToggles />
    </div>
  );
}
