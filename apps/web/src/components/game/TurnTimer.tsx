/** 残りがこれを切ると、時間のバーを赤くし、効果音と振動で知らせる */
export const WARN_MS = 5_000;

/**
 * 構築・ルート決定の残り時間。操作の枠の上の段に出す。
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
