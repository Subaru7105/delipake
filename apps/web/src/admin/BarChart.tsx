import { useLayoutEffect, useRef, useState } from 'react';

export interface BarDatum {
  /** YYYY-MM-DD（日本時間） */
  readonly day: string;
  readonly value: number;
}

const HEIGHT = 180;
const MARGIN = { top: 18, right: 8, bottom: 24, left: 32 };
/** 棒の太さの上限（帯いっぱいには塗らず、残りは空ける） */
const MAX_BAR = 24;
const RADIUS = 4;

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];
/** 12/20（日） */
export function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${m}/${d}（${WEEKDAYS[w]}）`;
}
const shortLabel = (day: string) => {
  const [, m, d] = day.split('-').map(Number);
  return `${m}/${d}`;
};

/** 目盛りの上限と間隔（1・2・5 の倍数。人数・回数なので整数） */
export function niceScale(max: number, ticks = 4): { max: number; step: number } {
  if (max <= ticks) return { max: ticks, step: 1 };
  const raw = max / ticks;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * pow).find((s) => s >= raw)!;
  return { max: Math.ceil(max / step) * step, step };
}

/** 上の角だけ丸い棒（下は基準線にそろえて四角） */
function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(RADIUS, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * 日ごとの縦棒グラフ（1系列）。棒に指やマウスを乗せると、その日の数を出す。
 * 色は棒だけ。数字や文字は文字の色で書く
 */
export function BarChart({ data, unit, label }: { data: readonly BarDatum[]; unit: string; label: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, el.clientWidth)));
    ro.observe(el);
    setWidth(Math.max(240, el.clientWidth));
    return () => ro.disconnect();
  }, []);

  const n = data.length;
  const plotW = width - MARGIN.left - MARGIN.right;
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const { max, step } = niceScale(Math.max(0, ...data.map((d) => d.value)));
  const band = plotW / Math.max(1, n);
  const barW = Math.max(2, Math.min(MAX_BAR, band - 2));
  const y = (v: number) => MARGIN.top + plotH - (v / max) * plotH;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  // 日付の目盛りは6つほどに間引く（いちばん新しい日は必ず出す）
  const every = Math.max(1, Math.ceil(n / 6));
  const last = data.at(-1);
  const hovered = hover !== null ? data[hover] : null;

  return (
    <div className="bar-chart" ref={wrap} onMouseLeave={() => setHover(null)}>
      <svg width={width} height={HEIGHT} role="img" aria-label={`${label}（${n}日分。表で見るで数字を確かめられます）`}>
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(t)} y2={y(t)} />
            <text className="tick" x={MARGIN.left - 6} y={y(t)} dy="0.32em" textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = MARGIN.left + band * i + (band - barW) / 2;
          const h = y(0) - y(d.value);
          return (
            <g key={d.day}>
              {d.value > 0 && <path className={`bar${hover === i ? ' on' : ''}`} d={barPath(x, y(d.value), barW, h)} />}
              {(i % every === (n - 1) % every) && (
                <text className="tick" x={x + barW / 2} y={HEIGHT - 6} textAnchor="middle">
                  {shortLabel(d.day)}
                </text>
              )}
              {/* 当たり判定は棒より広く、帯の高さいっぱい */}
              <rect
                className="hit"
                x={MARGIN.left + band * i}
                y={MARGIN.top}
                width={band}
                height={plotH}
                tabIndex={0}
                aria-label={`${dayLabel(d.day)} ${d.value}${unit}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                onTouchStart={() => setHover(i)}
              />
            </g>
          );
        })}
        <line className="baseline" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(0)} y2={y(0)} />
        {/* いちばん新しい日の数だけ、棒の上に書く */}
        {last && (
          <text className="value" x={MARGIN.left + band * (n - 1) + band / 2} y={y(last.value) - 5} textAnchor="middle">
            {last.value}
          </text>
        )}
      </svg>
      {hovered && hover !== null && (
        <div
          className="chart-tip"
          style={{ left: Math.min(width - 120, Math.max(0, MARGIN.left + band * hover + band / 2 - 60)), top: Math.max(0, y(hovered.value) - 52) }}
          role="status"
        >
          <div className="chart-tip-day">{dayLabel(hovered.day)}</div>
          <div>
            <strong>{hovered.value}</strong>
            {unit}
          </div>
        </div>
      )}
    </div>
  );
}
