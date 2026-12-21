import { levelOf } from '@delipake/protocol';
import { useEffect, useRef, useState } from 'react';

/**
 * 経験値のバー（今のレベルでたまった分）。xp を少しずつ増やして渡すと伸び、
 * レベルが上がった瞬間はバーが光る（満タン → 0 に戻って続きが伸びる）
 */
export function XpBar({ xp }: { xp: number }) {
  const lv = levelOf(xp);
  const prevLevel = useRef(lv.level);
  const [burst, setBurst] = useState(0);
  useEffect(() => {
    if (lv.level > prevLevel.current) setBurst((b) => b + 1);
    prevLevel.current = lv.level;
  }, [lv.level]);
  return (
    <div className="xp-bar" aria-hidden="true">
      <div className="xp-fill" style={{ transform: `scaleX(${lv.into / lv.need})` }} />
      {burst > 0 && <span key={burst} className="xp-burst" />}
    </div>
  );
}
