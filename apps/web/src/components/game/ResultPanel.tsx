import type { PlayerId } from '@delipake/core';
import { levelOf, type MatchReward } from '@delipake/protocol';
import { playerStyle } from '../../theme';

export function ResultPanel(props: {
  ranking: readonly (readonly PlayerId[])[];
  nameOf: (id: PlayerId) => string;
  me: PlayerId | null;
  onRestart: (() => void) | null;
  waitingText: string | undefined;
  /** この試合でもらった経験値（オンライン対戦で、アカウントで遊んだときだけ） */
  reward?: MatchReward | null;
  onQuit: () => void;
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

/** もらった経験値と、次のレベルまでのバー（レベルが上がったら知らせる） */
function RewardBox({ reward }: { reward: MatchReward }) {
  const lv = levelOf(reward.xp);
  const up = reward.levelAfter > reward.levelBefore;
  return (
    <div className={`reward${up ? ' level-up' : ''}`} role="status">
      <div className="reward-head">
        <span className="reward-gain">+{reward.gained} EXP</span>
        <span className="reward-level">{up ? `レベルアップ！ Lv.${reward.levelBefore} → Lv.${reward.levelAfter}` : `Lv.${lv.level}`}</span>
      </div>
      <div className="xp-bar" aria-label={`次のレベルまで ${lv.need - lv.into} EXP`}>
        <div className="xp-fill" style={{ transform: `scaleX(${lv.into / lv.need})` }} />
      </div>
      <div className="reward-next">次のレベルまで あと {lv.need - lv.into} EXP</div>
    </div>
  );
}
