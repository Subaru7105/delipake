import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NewsButton } from './news/NewsButton';
import { PacketSprite } from './components/PacketSprite';
import { ONLINE_ENABLED } from './config';
import {
  countTutorialCornerView,
  markTutorialSeen,
  MOVED_HINT_VIEWS,
  tutorialSeen,
} from './game/tutorial';
import { loadSession } from './online/connection';
import { OnlineScreen, type OnlineAutoStart } from './online/OnlineScreen';
import { TitleReplay } from './title/TitleReplay';
import { TitleRooms } from './title/TitleRooms';
import { ProfileScreen } from './account/ProfileScreen';
import { useAccount } from './account/account';
import { levelOf } from '@delipake/protocol';
import { LobbySeats } from './components/LobbySeats';
import { MAX_PLAYERS, MIN_PLAYERS, RACE_BOTS } from '@delipake/protocol';
import type { RaceItem } from '@delipake/core';
import { loadCpuSetup, saveCpuSetup, type CpuSetup } from './race/cpuSetup';
import { PLAYER_STYLES } from './theme';
import { RaceScreen } from './race/RaceScreen';
import { BUILD_MS, ROUTE_MS, useRaceGame } from './race/useRaceGame';
import { useCpuBonus } from './race/useCpuBonus';
import { loadCpuGame, type CpuSave } from './race/cpuSave';
import { takeReloadResume, useNoPullToRefresh } from './components/pageReload';

type Mode = 'title' | 'tutorial' | 'cpuSetup' | 'cpu' | 'online' | 'profile';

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
  // タイトルの「募集中の部屋」から入るとき
  const [autoStart, setAutoStart] = useState<OnlineAutoStart | null>(null);
  // CPU対戦を最後まで遊んだら、1日1回の経験値ボーナス（アカウントがあるオンライン版だけ）
  const cpuReward = useCpuBonus(mode === 'cpu' && !cpu.controller?.practice ? cpu.controller : null, ONLINE_ENABLED);
  // CPU対戦の再読み込みボタンで読み込み直したときは、タイトルを挟まずに続きから再開する
  // （オンライン対戦は、保存してある参加情報で自動でつなぎ直す）
  useLayoutEffect(() => {
    if (!takeReloadResume() || mode !== 'title') return;
    const save = loadCpuGame();
    if (!save) return;
    cpu.resume(save);
    setMode('cpu');
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
        // 説明のあとは、本物の盤面で練習（CPU1人・制限時間なし。CPUは検問を置かない）
        onPractice={() => {
          markTutorialSeen();
          cpu.start(2, false, 'trap', true);
          setMode('cpu');
        }}
      />
    );
  }
  if (mode === 'online' && ONLINE_ENABLED) {
    return (
      <OnlineScreen
        initialCode={inviteCode()}
        autoStart={autoStart}
        onBack={backToTitle}
        // 待合室でCPUだけと始めたら、部屋を抜けて、この端末の中でCPU対戦として動かす（一時停止・続きから・電子署名の回数なし）
        onLocalStart={(players, timer, item) => {
          history.replaceState(null, '', location.pathname);
          cpu.start(players, timer, item);
          setMode('cpu');
        }}
        // サーバーにつながらないときは、オフラインの準備画面でCPUと遊ぶ
        onOffline={() => {
          history.replaceState(null, '', location.pathname);
          setMode('cpuSetup');
        }}
      />
    );
  }
  if (mode === 'cpu' && cpu.controller) {
    const ctl = cpu.controller;
    return (
      <RaceScreen
        ctl={{
          ...ctl,
          reward: cpuReward,
          quit: () => { ctl.quit(); setMode('title'); },
          end: () => { ctl.end?.(); setMode('title'); },
        }}
      />
    );
  }

  if (mode === 'profile' && ONLINE_ENABLED) return <ProfileScreen onBack={() => setMode('title')} />;

  if (mode === 'cpuSetup') {
    return (
      <CpuSetupScreen
        onStart={(players, timer, item) => {
          cpu.start(players, timer, item);
          setMode('cpu');
        }}
        onBack={() => setMode('title')}
      />
    );
  }

  return (
    <TitleScreen
      onPlay={() => {
        // オンライン版は、すぐ非公開の部屋を作って待合室へ（CPUだけで始めれば端末の中で動かす）。CPUだけのサイトは準備画面へ
        if (ONLINE_ENABLED) {
          setAutoStart({ t: 'create', visibility: 'private' });
          setMode('online');
        } else setMode('cpuSetup');
      }}
      onContinue={(save) => {
        cpu.resume(save);
        setMode('cpu');
      }}
      onOnline={(start) => {
        setAutoStart(start ?? null);
        setMode('online');
      }}
      onTutorial={() => setMode('tutorial')}
      onProfile={() => setMode('profile')}
    />
  );
}

/** 最初の説明のカードの枚数（あなたの使命・ターンの流れ）。そのあとは練習試合で操作して覚える */
const INTRO_CARDS = 2;

/**
 * チュートリアル：何のゲームかを2枚だけ見せて、「練習をはじめる」で本物の盤面の練習試合へ。
 * 難しい説明（ウイルス・盾など）は「くわしいルール」で、今までのカードを全部見られる。初回はスキップもできる
 */
function TutorialScreen({ onClose, onPractice }: { onClose: () => void; onPractice: () => void }) {
  const [first] = useState(() => !tutorialSeen());
  const [full, setFull] = useState(false);
  // カードをめくる指で更新されないよう、チュートリアルの間も「引っぱって更新」を止める
  useNoPullToRefresh();
  return (
    <div className="setup tutorial">
      <header className="tutorial-head">
        <h1 className="title small">{full ? 'くわしいルール' : first ? 'ようこそ！' : 'チュートリアル'}</h1>
        <button className="ghost" onClick={onClose}>
          {first ? 'スキップ' : 'とじる'}
        </button>
      </header>
      <p className="hint">
        {full
          ? '→ でめくれます。「✋ やってみる」で実際にさわって試せます。'
          : `${first ? 'まずは、どんなゲームか見てみよう。' : ''}→ でめくれます。`}
      </p>
      <Suspense fallback={<p className="hint">読み込み中…</p>}>
        {full ? (
          <RulesGuide key="full" onFinish={onPractice} finishLabel="練習してみる ▶" />
        ) : (
          <RulesGuide key="intro" onFinish={onPractice} count={INTRO_CARDS} finishLabel="練習をはじめる ▶" />
        )}
      </Suspense>
      <button className="ghost tutorial-switch" onClick={() => setFull((f) => !f)}>
        {full ? '← はじめの説明にもどる' : 'くわしいルールを全部読む'}
      </button>
    </div>
  );
}

function TitleScreen(props: {
  onPlay: () => void;
  onContinue: (save: CpuSave) => void;
  onOnline: (start?: OnlineAutoStart) => void;
  onTutorial: () => void;
  onProfile: () => void;
}) {
  // 途中のCPU対戦があれば、いちばん上に「続きから」を出す（うっかり再読み込みしても戻れる）
  const [save] = useState(loadCpuGame);
  const corner = useTutorialCorner();
  return (
    <div className="setup">
      <div className="title-top">
        <div className="title-top-left">
          <NewsButton online={ONLINE_ENABLED} />
          <TutorialCornerButton onClick={props.onTutorial} hint={corner.hint} onCloseHint={corner.closeHint} />
        </div>
        {ONLINE_ENABLED && <ProfileChip onClick={props.onProfile} />}
      </div>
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


      {!ONLINE_ENABLED && <p className="notice">オンライン対戦は準備中です。CPU対戦で遊べます。</p>}

      {/*
        入口は「対戦する」の1つ。押すとすぐ部屋ができ（オンライン版）、待合室でCPUを足すか、ルームコードで人を呼んで始める。
        CPUと遊ぶのも、非公開の部屋にCPUだけを足すのと同じなので、ボタンを分けない
      */}
      <div className="mode-row single">
        <button className="primary big mode-btn" onClick={props.onPlay}>
          対戦する
          <small>{ONLINE_ENABLED ? 'CPUと・だれかと' : 'CPUと遊ぶ'}</small>
        </button>
      </div>
      {ONLINE_ENABLED && (
        <TitleRooms
          onJoin={(code) => props.onOnline({ t: 'join', code })}
          onJoinByCode={() => props.onOnline()}
          onCreate={() => props.onOnline({ t: 'create', visibility: 'public' })}
        />
      )}
      <TitleReplay />
    </div>
  );
}

/**
 * チュートリアルの入口は、タイトル左上（お知らせの右）のアイコン。初めて開いたときはタイトルより先にチュートリアルを見せるので、
 * 中央に大きなボタンは置かない。そのあとタイトル画面を出した2回目までは「ここからいつでも見られます」の吹き出しを出す
 */
function useTutorialCorner(): { hint: boolean; closeHint: () => void } {
  // 今回のタイトル画面が何回目か（1回の表示で1回だけ数える）
  const [view, setView] = useState<number | null>(null);
  const counted = useRef(false);
  useEffect(() => {
    if (counted.current) return;
    counted.current = true;
    setView(countTutorialCornerView());
  }, []);
  const [closed, setClosed] = useState(false);
  return { hint: view !== null && view <= MOVED_HINT_VIEWS && !closed, closeHint: () => setClosed(true) };
}

/** タイトル左上の、チュートリアルのボタン（本の形）と、その説明の吹き出し（押すと消える） */
function TutorialCornerButton({ onClick, hint, onCloseHint }: { onClick: () => void; hint: boolean; onCloseHint: () => void }) {
  return (
    <div className="tutorial-corner">
      <button className="news-btn" onClick={onClick} aria-label="チュートリアル" title="チュートリアル">
        <svg viewBox="0 0 24 24" className="news-icon" aria-hidden="true">
          <path
            d="M12 6.5C10.2 5 7.6 4.5 4 4.8v13.4c3.6-.3 6.2.2 8 1.7m0-13.4c1.8-1.5 4.4-2 8-1.7v13.4c-3.6-.3-6.2.2-8 1.7m0-13.4v13.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      {hint && (
        <div className="corner-hint" role="note" onClick={onCloseHint}>
          チュートリアルは、
          <br />
          ここからいつでも見られます
        </div>
      )}
    </div>
  );
}

/** CPU対戦の準備。オンラインの待合室と同じ並びで、空き枠に「＋ CPUを追加」して人数を決める */
function CpuSetupScreen(props: { onStart: (players: number, timer: boolean, item: RaceItem) => void; onBack: () => void }) {
  const [setup, setSetup] = useState(loadCpuSetup);
  const update = (next: CpuSetup) => {
    setSetup(next);
    saveCpuSetup(next);
  };
  const players = setup.bots + 1;
  // CPUは席の順に決まった相手が入るので、外せるのは最後に足したCPUだけ
  const seats = PLAYER_STYLES.slice(0, players).map((p, i) =>
    i === 0
      ? { playerId: p.id, name: 'あなた', you: true, item: setup.item, itemEdit: { onChange: (item: RaceItem) => update({ ...setup, item }), signatureNote: 'CPU対戦では何回でも使える' } }
      : {
          playerId: p.id,
          name: RACE_BOTS[i - 1]!.name,
          cpu: true,
          ...(RACE_BOTS[i - 1]!.item === 'signature' ? { item: 'signature' as const } : {}),
          onRemove: i === players - 1 ? () => update({ ...setup, bots: setup.bots - 1 }) : undefined,
        },
  );

  return (
    <div className="setup">
      <h1 className="title small">DELIPAKE</h1>
      <h2 className="setup-heading">CPU対戦</h2>
      <LobbySeats
        seats={seats}
        emptyLabel="空き"
        onAdd={players < MAX_PLAYERS ? () => update({ ...setup, bots: setup.bots + 1 }) : undefined}
        onFill={() => update({ ...setup, bots: MAX_PLAYERS - 1 })}
      />
      <p className="hint small seat-tap-hint">枠をタップすると、くわしく見られます（自分の枠ではアイテムを選べます）</p>
      <label className="toggle">
        <input type="checkbox" checked={setup.timer} onChange={(e) => update({ ...setup, timer: e.target.checked })} />
        制限時間あり（構築{BUILD_MS / 1000}秒・ルート{ROUTE_MS / 1000}秒）
      </label>
      <button className="primary big" disabled={players < MIN_PLAYERS} onClick={() => props.onStart(players, setup.timer, setup.item)}>
        {players < MIN_PLAYERS ? 'CPUを追加すると開始できます' : '対戦開始'}
      </button>
      <button className="ghost" onClick={props.onBack}>
        ← タイトルへ
      </button>
    </div>
  );
}

/** タイトル右上の、プロフィールへ進むボタン（名前とレベル） */
function ProfileChip({ onClick }: { onClick: () => void }) {
  const account = useAccount();
  return (
    <button className="profile-chip" onClick={onClick} aria-label="プロフィール">
      <svg viewBox="0 0 24 24" className="profile-chip-icon" aria-hidden="true">
        <circle cx="12" cy="8" r="4" fill="currentColor" />
        <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" fill="currentColor" />
      </svg>
      {account.status === 'ready' ? (
        <>
          <span className="profile-chip-name">{account.profile.name}</span>
          <span className="level-tag">Lv.{levelOf(account.profile.xp).level}</span>
        </>
      ) : (
        <span className="profile-chip-name">プロフィール</span>
      )}
    </button>
  );
}
