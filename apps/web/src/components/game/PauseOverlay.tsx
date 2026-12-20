import { useState } from 'react';
import { FeelToggles } from '../../feel/FeelToggles';

/**
 * 一時停止中：画面全体を覆い、再開するまで操作できないようにする。
 * 「タイトルへ」は途中経過を残す（タイトルの「続きから」で再開できる）。
 * 「対戦を終了」は途中経過を消す（消すと戻せないので、もう一度確かめる）
 */
export function PauseOverlay({ onResume, onQuit, onEnd }: { onResume: () => void; onQuit: () => void; onEnd?: (() => void) | undefined }) {
  const [ending, setEnding] = useState(false);
  if (ending && onEnd) {
    return (
      <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="対戦の終了の確認">
        <div className="pause-card">
          <div className="pause-title">対戦を終了しますか？</div>
          <p className="hint">この対戦の途中経過は消えて、「続きから」で再開できなくなります。</p>
          <button className="primary big" onClick={() => setEnding(false)} autoFocus>
            もどる
          </button>
          <button onClick={onEnd}>終了する</button>
        </div>
      </div>
    );
  }
  return (
    <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="一時停止中">
      <div className="pause-card">
        <div className="pause-title">一時停止中</div>
        <p className="hint">残り時間・ボット・配送はすべて止まっています</p>
        <button className="primary big" onClick={onResume} autoFocus>
          ▶ 再開
        </button>
        <FeelToggles />
        <div className="pause-exits">
          <button onClick={onQuit}>タイトルへ</button>
          {onEnd && <button onClick={() => setEnding(true)}>対戦を終了</button>}
        </div>
        {onEnd && <p className="hint small">タイトルへ戻っても、「続きから」でこの対戦を再開できます</p>}
      </div>
    </div>
  );
}
