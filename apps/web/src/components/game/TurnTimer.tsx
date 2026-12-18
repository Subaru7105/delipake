/** 残りがこれを切ると、時間のバーを赤く点滅させ、自分の手番なら端末を振動させる */
export const WARN_MS = 5_000;

/**
 * 手番の残り時間。自分の手番ではスティックの横（スクロールせずに見える位置）に出す。
 * バーは幅ではなく transform で縮め、0.1秒ごとの更新でレイアウトの計算が起きないようにする。
 */
export function TurnTimer({ remainingMs, turnMs, color }: { remainingMs: number; turnMs: number; color: string }) {
  const warn = remainingMs <= WARN_MS;
  return (
    <div className={`timer ${warn ? 'warn' : ''}`}>
      <div
        className="timer-fill"
        style={{ transform: `scaleX(${remainingMs / turnMs})`, background: warn ? '#f87171' : color }}
      />
      <span>{Math.ceil(remainingMs / 1000)}</span>
    </div>
  );
}
