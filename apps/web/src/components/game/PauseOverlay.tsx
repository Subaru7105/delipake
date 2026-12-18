import { FeelToggles } from '../../feel/FeelToggles';

/** 一時停止中：画面全体を覆い、再開するまで操作できないようにする */
export function PauseOverlay({ onResume, onQuit }: { onResume: () => void; onQuit: () => void }) {
  return (
    <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="一時停止中">
      <div className="pause-card">
        <div className="pause-title">一時停止中</div>
        <p className="hint">残り時間・ボット・配送はすべて止まっています</p>
        <button className="primary big" onClick={onResume} autoFocus>
          ▶ 再開
        </button>
        <FeelToggles />
        <button onClick={onQuit}>タイトルへ</button>
      </div>
    </div>
  );
}
