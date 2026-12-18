import { DEFAULT_CONFIG } from '@delipake/core';
import { lazy, Suspense, useState } from 'react';
import { resetCoach } from './components/Coach';
import { GameScreen } from './components/GameScreen';
import { PacketSprite } from './components/PacketSprite';
import { ONLINE_ENABLED } from './config';
import { markTutorialSeen, tutorialSeen } from './game/tutorial';
import { loadSession } from './online/connection';
import { OnlineScreen } from './online/OnlineScreen';
import { PLAYER_STYLES } from './theme';
import { TURN_MS, useBotGame } from './cpu/useBotGame';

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
  const cpu = useBotGame();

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
    return <GameScreen ctl={{ ...cpu.controller, quit: () => { cpu.controller?.quit(); setMode('title'); } }} />;
  }

  return (
    <TitleScreen
      onCpu={(players, timer) => {
        cpu.start(players, timer);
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
        {first ? 'まずは遊び方を見てみよう。' : ''}→ を押すか、左右にスワイプしてめくれます。
      </p>
      <Suspense fallback={<p className="hint">読み込み中…</p>}>
        <RulesGuide onFinish={onClose} />
      </Suspense>
    </div>
  );
}

function TitleScreen(props: {
  onCpu: (players: number, timer: boolean) => void;
  onOnline: () => void;
  onTutorial: () => void;
}) {
  const [players, setPlayers] = useState(4);
  const [timer, setTimer] = useState(true);
  const [coachReset, setCoachReset] = useState(false);
  const onResetCoach = () => {
    resetCoach();
    setCoachReset(true);
  };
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
          手番の制限時間 {TURN_MS / 1000}秒
        </label>
        <button className="big" onClick={() => props.onCpu(players, timer)}>
          CPUと対戦
        </button>
      </fieldset>

      <details className="rules">
        <summary>くわしいルール（文章）</summary>
        <div className="rules-text">
          <ul>
            <li>手番では、点から隣の点へなぞって（または点と点の間をタップして「＋ つなぐ」で）線を1本つなぎ、既にある線（誰の線でも可）をタップして「✂ 切る」で1本切れます。片方だけでもかまいません。「手番終了」か時間切れで確定し、それまでは ↶ ↷ で戻せます。</li>
            <li>既にある線の上をなぞると（またはタップして「重ね塗り」で）重ね塗りになります（「つなぐ」を1回使い、線は自分の色になります）。重ね塗りした線は、切られても1回分残ります（古いほうから消えます）。絶対に通りたい線の守りに使えます。</li>
            <li>つなぐも切るもしないでパスすると、次の手番につなげる線と切れる線がそれぞれ＋1されます（最大＋{DEFAULT_CONFIG.maxSavedAdds}、ためた数は全員に見えます）。線を1本でもつなぐと、つなぐ分は元に戻ります（一部しか使わなくても残りは消えます）。切る分も同じで、1本でも切ると元に戻ります。</li>
            <li>盤面の下のスティックを倒して、進む方向を選べます。自分の手番でなくても、全員の手番が終わるまでいつでも選び直せます。選んだ方向は他の人には見えません。</li>
            <li>全員の手番が終わると、全パケットが一斉に1マス進みます。選んだ方向に線がなければ、その場に留まります。</li>
            <li>方向を選ばなかったときは、前回と同じ向きに進もうとします。</li>
            <li>自分の記号の宛先サーバーに着けば配送完了。他人の宛先に着くと誤配送で停止します。最大{DEFAULT_CONFIG.maxRounds}ラウンド。</li>
          </ul>
        </div>
        <button className="ghost coach-reset" onClick={onResetCoach} disabled={coachReset}>
          {coachReset ? '次の対戦で操作の案内を表示します' : '操作の案内をもう一度表示する'}
        </button>
      </details>
    </div>
  );
}
