import { RoomCountdown } from '../../online/RoomCountdown';
import type { PlayerId } from '@delipake/core';
import { CPU_BONUS_XP, levelOf, MIN_ACTIVE_TURNS, XP_FULL_GAMES_PER_DAY, XP_HALF_GAMES_PER_DAY, type MatchReward, type RewardNote } from '@delipake/protocol';
import { XpBar } from '../../account/XpBar';
import { useAnimatedXp } from '../../account/xpAnim';
import { playerStyle } from '../../theme';

export function ResultPanel(props: {
  ranking: readonly (readonly PlayerId[])[];
  nameOf: (id: PlayerId) => string;
  me: PlayerId | null;
  onRestart: (() => void) | null;
  waitingText: string | undefined;
  /** この試合でもらった経験値（オンライン対戦で、アカウントで遊んだとき。CPU対戦は1日1回のボーナス） */
  reward?: MatchReward | null;
  onQuit: () => void;
  /** ルームが閉じる時刻（オンライン対戦の再戦待ち） */
  closesAt?: number | null;
}) {
  const { ranking, nameOf, me, onRestart, waitingText, onQuit, reward } = props;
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
      {reward && <RewardBox reward={reward} />}
      {!onRestart && waitingText && <p className="hint">{waitingText}</p>}
      {props.closesAt != null && <RoomCountdown at={props.closesAt} />}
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

/** 経験値が満額にならなかった理由の説明 */
const REWARD_NOTES: Record<RewardNote, string> = {
  half: `今日は${XP_FULL_GAMES_PER_DAY}試合を超えたので、経験値は半分です`,
  capped: `今日の経験値は上限（${XP_HALF_GAMES_PER_DAY}試合）に達しました。試合数と1位の回数は記録されます`,
  inactive: `自分で操作したターンが${MIN_ACTIVE_TURNS}回に届かなかったので、経験値は付きません`,
  solo: '自分で操作したアカウントの人が2人そろわなかったので、経験値は付きません',
  cpu_done: `CPU対戦のボーナスは、今日はもう受け取りました。明日また +${CPU_BONUS_XP} EXP もらえます`,
};

/** 結果が出てから、バーが伸び始めるまでの間（順位を先に見てもらう） */
const REWARD_DELAY_MS = 500;

/**
 * もらった経験値と、次のレベルまでのバー。
 * もらう前の長さから伸ばし、数字も数え上げる。レベルが上がったところで「レベルアップ！」を出す
 */
function RewardBox({ reward }: { reward: MatchReward }) {
  const from = reward.xp - reward.gained;
  const shown = useAnimatedXp(from, reward.xp, REWARD_DELAY_MS);
  const lv = levelOf(shown);
  const up = lv.level > reward.levelBefore;
  const done = shown >= reward.xp;
  const finalLv = levelOf(reward.xp);
  const summary =
    `${reward.kind === 'cpu' ? '今日のCPU対戦ボーナス ' : ''}経験値 +${reward.gained}。` +
    (reward.levelAfter > reward.levelBefore ? `レベルアップ、レベル${reward.levelAfter}。` : `レベル${reward.levelAfter}。`) +
    `次のレベルまで あと${finalLv.need - finalLv.into}。`;
  return (
    <div className={`reward${up ? ' level-up' : ''}${done && reward.gained > 0 ? ' done' : ''}`}>
      <p className="sr-only" role="status">
        {summary}
      </p>
      {reward.kind === 'cpu' && <div className="reward-kind" aria-hidden="true">今日のCPU対戦ボーナス</div>}
      <div className="reward-head" aria-hidden="true">
        <span className="reward-gain">+{shown - from} EXP</span>
        <span className="reward-level" key={up ? 'up' : 'lv'}>
          {up ? `レベルアップ！ Lv.${reward.levelBefore} → Lv.${lv.level}` : `Lv.${lv.level}`}
        </span>
      </div>
      <XpBar xp={shown} />
      <div className="reward-next" aria-hidden="true">
        次のレベルまで あと {lv.need - lv.into} EXP
      </div>
      {reward.note && <p className="reward-note">{REWARD_NOTES[reward.note]}</p>}
    </div>
  );
}
