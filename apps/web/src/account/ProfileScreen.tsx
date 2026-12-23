import { CPU_BONUS_XP, MAX_NAME_LENGTH, levelOf } from '@delipake/protocol';
import { useEffect, useState } from 'react';
import { PacketSprite } from '../components/PacketSprite';
import { PLAYER_STYLES } from '../theme';
import { accountErrorText, redeemTransferCode, refreshAccount, renameAccount, useAccount } from './account';
import { XpBar } from './XpBar';
import { loadSeenXp, saveSeenXp, useAnimatedXp, xpStartFor } from './xpAnim';

/** 画面を開いてから、バーが伸び始めるまでの間 */
const PROFILE_XP_DELAY_MS = 350;

/**
 * プロフィール：名前（最初は自動で決まる。変えられる）・ユーザID・レベルと経験値・成績・引継ぎコード。
 * 経験値はオンライン対戦の順位でたまる（CPU対戦は1試合ごとに決まった量）。
 * 前にこの画面を見たときから増えた分は、バーを前の長さから伸ばして見せる。
 */
export function ProfileScreen({ onBack }: { onBack: () => void }) {
  const account = useAccount();
  return (
    <div className="setup profile">
      <header className="tutorial-head">
        <h1 className="title small">プロフィール</h1>
        <button className="ghost" onClick={onBack}>
          とじる
        </button>
      </header>
      {account.status === 'loading' && <p className="hint">読み込み中…</p>}
      {account.status === 'error' && (
        <>
          <p className="notice">サーバーにつながりません。通信のよい所で、もう一度お試しください。</p>
          <button onClick={refreshAccount}>もう一度読み込む</button>
        </>
      )}
      {account.status === 'ready' && <ProfileBody key={account.profile.userId} profile={account.profile} />}
    </div>
  );
}

function ProfileBody({ profile }: { profile: Extract<ReturnType<typeof useAccount>, { status: 'ready' }>['profile'] }) {
  // 前にこの画面で見た経験値（この端末に覚えておく）から、今の値まで伸ばす
  const [start] = useState(() => xpStartFor(loadSeenXp(profile.userId), profile.xp));
  useEffect(() => saveSeenXp(profile.userId, profile.xp), [profile.userId, profile.xp]);
  const shown = useAnimatedXp(start, profile.xp, PROFILE_XP_DELAY_MS);
  const lv = levelOf(shown);
  const finalLv = levelOf(profile.xp);
  const leveledUp = lv.level > levelOf(start).level;
  return (
    <>
      <section className="profile-card">
        <svg className="profile-avatar" viewBox="-24 -24 48 48" aria-hidden="true">
          <PacketSprite tapeColor={PLAYER_STYLES[0]!.color} pixel={3.5} {...(profile.dev ? { variant: 'dev' as const } : {})} />
        </svg>
        <div className="profile-who">
          <div className="profile-name">{profile.name}</div>
          <div className="profile-id">ユーザID {profile.userId}</div>
        </div>
        <div className={`profile-level${leveledUp ? ' up' : ''}`} key={lv.level} aria-label={`レベル ${finalLv.level}`}>
          <small>Lv.</small>
          {lv.level}
        </div>
      </section>

      <section className="profile-xp">
        {start < profile.xp && (
          <div className="profile-gain" aria-label={`前回から 経験値 +${profile.xp - start}`}>
            前回から <strong aria-hidden="true">+{shown - start} EXP</strong>
            {leveledUp && <span className="profile-gain-up" aria-hidden="true">レベルアップ！</span>}
          </div>
        )}
        <XpBar xp={shown} />
        <div className="profile-xp-text">
          <span aria-label={`次のレベルまで あと ${finalLv.need - finalLv.into} EXP`}>
            <span aria-hidden="true">次のレベルまで あと {lv.need - lv.into} EXP</span>
          </span>
          <span>合計 {profile.xp} EXP</span>
        </div>
        <div className="profile-stats">
          <span>
            オンライン対戦 <strong>{profile.games}</strong> 回
          </span>
          <span>
            1位 <strong>{profile.wins}</strong> 回
          </span>
        </div>
        <p className="hint small">
          経験値は、アカウントの2人以上で遊んだオンライン対戦の順位でたまります。CPU対戦（自分とCPUだけのオンライン対戦も）は、最後まで遊ぶたびに +{CPU_BONUS_XP} EXP もらえます。
        </p>
      </section>

      <NameForm current={profile.name} />
      <TransferCode code={profile.transferCode} />
      <RedeemForm />
    </>
  );
}

function NameForm({ current }: { current: string }) {
  const [name, setName] = useState(current);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const changed = name.trim() !== current && name.trim().length > 0;
  return (
    <form
      className="profile-section"
      onSubmit={(e) => {
        e.preventDefault();
        if (!changed || busy) return;
        setBusy(true);
        renameAccount(name)
          .then(() => setMessage('名前を変えました'))
          .catch((err: unknown) => setMessage(accountErrorText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <label className="field">
        <span>名前</span>
        <input value={name} maxLength={MAX_NAME_LENGTH} autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
      </label>
      <button type="submit" disabled={!changed || busy}>
        名前を変える
      </button>
      {message && (
        <p className="hint small" role="status">
          {message}
        </p>
      )}
    </form>
  );
}

function TransferCode({ code }: { code: string }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  return (
    <section className="profile-section">
      <h2 className="setup-heading">引継ぎコード</h2>
      <div className="transfer-row">
        <code className="transfer-code" aria-label="引継ぎコード">
          {shown ? code : '••••-••••-••••'}
        </code>
        <button className="small" onClick={() => setShown((v) => !v)}>
          {shown ? '隠す' : '表示'}
        </button>
        <button
          className="small"
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => setCopied(true));
          }}
        >
          {copied ? 'コピーしました' : 'コピー'}
        </button>
      </div>
      <p className="hint small">
        機種変更のときは、新しい端末のプロフィールでこのコードを入力すると、名前・レベルを引き継げます。使うと新しいコードに変わり、この端末からは使えなくなります。ほかの人には教えないでください。
      </p>
    </section>
  );
}

function RedeemForm() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!open) {
    return (
      <button className="ghost" onClick={() => setOpen(true)}>
        別の端末から引き継ぐ
      </button>
    );
  }
  return (
    <form
      className="profile-section"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        redeemTransferCode(code)
          .then(() => {
            setMessage(null);
            setOpen(false);
          })
          .catch((err: unknown) => setMessage(accountErrorText(err)))
          .finally(() => setBusy(false));
      }}
    >
      <h2 className="setup-heading">別の端末から引き継ぐ</h2>
      <label className="field">
        <span>前の端末の引継ぎコード</span>
        <input
          value={code}
          placeholder="XXXX-XXXX-XXXX"
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
      </label>
      <p className="hint small">引き継ぐと、この端末の今のアカウントからは離れます（今のアカウントには戻れません）。</p>
      <button type="submit" className="primary" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length !== 12}>
        引き継ぐ
      </button>
      <button type="button" className="ghost" onClick={() => setOpen(false)}>
        やめる
      </button>
      {message && (
        <p className="hint small" role="alert">
          {message}
        </p>
      )}
    </form>
  );
}
