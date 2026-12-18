import type { Dir, Point } from '@delipake/core';
import { CELL, NODE_R, toPx } from '../../geometry';
import type { Drag } from './hitTest';

/** ドラッグ中の線。届いたら隣のノードまで実線、届く前は指の方向へ点線で伸ばす */
export function DragLine({ drag, color }: { drag: Drag; color: string }) {
  const x1 = toPx(drag.from.x);
  const y1 = toPx(drag.from.y);
  let x2: number;
  let y2: number;
  if (drag.to) {
    x2 = toPx(drag.to.x);
    y2 = toPx(drag.to.y);
  } else {
    const dx = drag.at.x - x1;
    const dy = drag.at.y - y1;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const len = Math.min(Math.abs(horizontal ? dx : dy), CELL);
    x2 = horizontal ? x1 + Math.sign(dx) * len : x1;
    y2 = horizontal ? y1 : y1 + Math.sign(dy) * len;
  }
  return (
    <g className="drag-line" pointerEvents="none">
      <circle cx={x1} cy={y1} r={NODE_R + 8} fill="none" stroke={color} strokeWidth={3} />
      <line
        x1={x1} y1={y1} x2={x2} y2={y2}
        stroke={color}
        strokeWidth={drag.to ? 8 : 5}
        strokeLinecap="round"
        strokeDasharray={drag.to ? undefined : '6 8'}
        opacity={drag.to ? 0.9 : 0.6}
      />
      {drag.to && <circle cx={x2} cy={y2} r={NODE_R + 8} fill={color} opacity={0.35} />}
    </g>
  );
}

export function DraftMark({ pair, color, text }: { pair: readonly [Point, Point]; color: string; text: string }) {
  const cx = (toPx(pair[0].x) + toPx(pair[1].x)) / 2;
  const cy = (toPx(pair[0].y) + toPx(pair[1].y)) / 2;
  return (
    <g className="draft-mark" pointerEvents="none">
      <circle cx={cx} cy={cy} r={15} fill="#0b0f1a" stroke={color} strokeWidth={3} />
      <text x={cx} y={cy} className="selection-symbol" fill={color}>{text}</text>
    </g>
  );
}

const ARROW_ROTATION: Record<Dir, number> = { N: 0, E: 90, S: 180, W: 270 };
const ARROW_PATH = 'M 0 -66 L 20 -44 L 8 -44 L 8 -36 L -8 -36 L -8 -44 L -20 -44 Z';

/**
 * パケットの外側に出す、進む方向の矢印（パケットの位置を原点に描く）。
 * その方向に線があれば塗りつぶして光らせ、なければ点線の輪郭だけにする。
 */
export function AimArrow({ dir, color, open }: { dir: Dir; color: string; open: boolean }) {
  return (
    <g transform={`rotate(${ARROW_ROTATION[dir]})`} pointerEvents="none">
      <g className={`aim-arrow ${open ? 'open' : 'blocked'}`}>
        {/* 下書きの線や印と同じ色でも見分けられるよう、暗い縁取りを敷く */}
        <path d={ARROW_PATH} fill="none" stroke="#0b0f1a" strokeWidth={9} strokeLinejoin="round" />
        <path
          d={ARROW_PATH}
          fill={open ? color : '#0b0f1a'}
          stroke={color}
          strokeWidth={3}
          strokeLinejoin="round"
          strokeDasharray={open ? undefined : '4 3'}
          filter={open ? 'url(#glow-box)' : undefined}
        />
      </g>
    </g>
  );
}

/** 重ね塗りの数（線の所有者記号の右上に出す） */
export function LayerCount({ count, color }: { count: number; color: string }) {
  return (
    <g transform="translate(15 -13)" pointerEvents="none">
      <rect x={-13} y={-10} width={26} height={20} rx={10} fill={color} stroke="#0b0f1a" strokeWidth={2} />
      <text className="layer-count">×{count}</text>
    </g>
  );
}

export function Badge({ text, color }: { text: string; color: string }) {
  return (
    <g transform="translate(18 -26)">
      <circle r={12} fill="#0b0f1a" stroke={color} strokeWidth={3} />
      <text className="badge-text" fill={color}>{text}</text>
    </g>
  );
}
