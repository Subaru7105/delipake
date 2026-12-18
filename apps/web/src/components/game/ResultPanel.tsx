import type { PlayerId } from '@delipake/core';
import { playerStyle } from '../../theme';

export function ResultPanel(props: {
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
