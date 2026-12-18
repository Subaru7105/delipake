import { RACE_DEFAULTS, type RaceCourseId } from '@delipake/core';
import { lazy, Suspense, useState } from 'react';
import { CourseSelect } from './components/CourseSelect';
import { PacketSprite } from './components/PacketSprite';
import { ONLINE_ENABLED } from './config';
import { markTutorialSeen, tutorialSeen } from './game/tutorial';
import { loadSession } from './online/connection';
import { OnlineScreen } from './online/OnlineScreen';
import { PLAYER_STYLES } from './theme';
import { RaceScreen } from './race/RaceScreen';
import { BUILD_MS, ROUTE_MS, useRaceGame } from './race/useRaceGame';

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
      onCpu={(players, timer, course) => {
        cpu.start(players, timer, course);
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
  onCpu: (players: number, timer: boolean, course: RaceCourseId) => void;
  onOnline: () => void;
  onTutorial: () => void;
}) {
  const [players, setPlayers] = useState(4);
  const [timer, setTimer] = useState(true);
  const [course, setCourse] = useState<RaceCourseId>('normal');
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
        <CourseSelect value={course} onChange={setCourse} />
        <label className="toggle">
          <input type="checkbox" checked={timer} onChange={(e) => setTimer(e.target.checked)} />
          制限時間あり（構築{BUILD_MS / 1000}秒・ルート{ROUTE_MS / 1000}秒）
        </label>
        <button className="big" onClick={() => props.onCpu(players, timer, course)}>
          CPUと対戦
        </button>
      </fieldset>

      <details className="rules">
        <summary>くわしいルール（文章）</summary>
        <div className="rules-text">
          <ul>
            <li>自分の色のテープを巻いた箱が、あなたのコマです。横に長いコースを、自分の色の地点1 → 地点2 → ゴールの順に通ります。地点とゴールは人ごとに違います。</li>
            <li>全員が同時に「ルート構築 → ルート決定 → 実行」を繰り返します。全員が「準備OK」「この道で決定」を押せば、時間を待たずに次へ進みます。</li>
            <li>早くゴールした人が勝ち。同じターンなら少ない歩数で着いた人が上です。{RACE_DEFAULTS.maxTurns}ターンで決着しなければ、通った地点の数と、次の地点までの近さで順位が決まります。</li>
            <li>コースは「ふつう（5行）」と「ひろい（6行）」から選べます。ひろいコースは、まん中に誰の地点もない抜け道があります。</li>
            <li>ルート構築（{BUILD_MS / 1000}秒）：点から隣の点へなぞるか、点と点の間をタップして「＋ つなぐ」で線をつなぎます。線は1人{RACE_DEFAULTS.stock}本まで（手持ちの線）で、使っても増えません。まちがえたら「↶ 戻す」で取り消せます。</li>
            <li>自分の線をタップして「♻ 回収」すると、手持ちの線が1本戻ります（「♻ 全部回収」でまとめて戻せます）。構築中は自分の線が光ります。</li>
            <li>ほかの人の線や初期の線（灰色）は消せません。ほかの人の線は持ち主が回収すると消えますが、「重ね塗り」しておけば残ります（手持ちの線を1本使います）。</li>
            <li>点をタップすると、トラップを1つ仕掛けられます（線は使いません）。自分にしか見えず、ほかの人が踏むとそのターンはそこで止まります（自分は踏んでも平気）。踏まれると全員に見えるようになり、その場に残ります。もう一度タップで回収、別の点で移せます。</li>
            <li>構築中のほかの人の操作は見えません。締め切ると全員の操作が同時に反映されます（つなぐ・重ね塗りが先、回収が後）。</li>
            <li>盤面は、下のスクロールバーか左右の ‹ › で横に動かします（盤面を指でなぞると線を引きます）。</li>
            <li>ルート決定（{ROUTE_MS / 1000}秒）：自分のコマから線の上をなぞって、一筆書きで道を描きます。途中で離しても、矢印の先から続けて描けます。道の途中の点を押すとそこまで戻せ、「けす」で描き直せます。動かないときは「ここで待つ」。</li>
            <li>実行：全員が決めた道を最後まで同時に進みます。コマどうしはぶつかりません。ほかの人の地点は素通りします。</li>
          </ul>
        </div>
      </details>
    </div>
  );
}
