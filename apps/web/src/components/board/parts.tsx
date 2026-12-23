import type { Point } from '@delipake/core';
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

/** 線の重なりの数（同じ所に2人以上が同時につないだとき。線の所有者記号の右上に出す） */
export function LayerCount({ count, color }: { count: number; color: string }) {
  return (
    <g transform="translate(15 -13)" pointerEvents="none">
      <rect x={-13} y={-10} width={26} height={20} rx={10} fill={color} stroke="#0b0f1a" strokeWidth={2} />
      <text className="layer-count">×{count}</text>
    </g>
  );
}

/** 盾のマーク（コマの左上）。used は盾でウイルスを防いだところ（割れて消える） */
export function ShieldBadge({ used = false }: { used?: boolean }) {
  return (
    <g transform="translate(-18 -26)" className={`shield-badge ${used ? 'used' : ''}`}>
      <path d="M0 -13 L11 -8 L11 1 C11 8 6 12 0 14 C-6 12 -11 8 -11 1 L-11 -8 Z" fill="#0b0f1a" stroke="#38bdf8" strokeWidth={3} strokeLinejoin="round" />
      <path d="M-5 0 L-1 4 L6 -4" fill="none" stroke="#38bdf8" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

/**
 * 電子署名のマーク（コマの左下。ペン先の形）。持っている人を全員に見せる。
 * used は検問を素通りして使ったところ（割れて消える。盾と同じ動き）
 */
export function SignatureBadge({ used = false }: { used?: boolean }) {
  return (
    <g transform="translate(-27 12)" className={`signature-badge ${used ? 'used' : ''}`}>
      <circle r={11.5} fill="#0b0f1a" stroke="#c4b5fd" strokeWidth={2.5} />
      <g transform="rotate(45)">
        <path d="M0 -8 L5.5 0 L0 8 L-5.5 0 Z" fill="#c4b5fd" />
        <path d="M0 0 L0 8" stroke="#0b0f1a" strokeWidth={1.6} />
        <circle cy={0} r={1.6} fill="#0b0f1a" />
      </g>
    </g>
  );
}

/** VPN をまだ使っていない人の印（コマの左下。電子署名と同じ場所。1人1つなので重ならない） */
export function VpnBadge() {
  return (
    <g transform="translate(-27 12)" className="vpn-badge">
      <circle r={11.5} fill="#0b0f1a" stroke="#fbbf24" strokeWidth={2.5} />
      <rect x={-5} y={-1} width={10} height={7.5} rx={1.5} fill="#fbbf24" />
      <path d="M-3 -1 V-3.5 a3 3 0 0 1 6 0 V-1" fill="none" stroke="#fbbf24" strokeWidth={1.8} />
    </g>
  );
}

/**
 * CPUが操作しているコマの札（コマの下）。offline は、回線が切れた人の代わりにCPUが操作している（枠を点線にする）
 */
export function CpuBadge({ offline = false }: { offline?: boolean }) {
  return (
    <g transform="translate(0 31)" className={`cpu-badge ${offline ? 'offline' : ''}`}>
      <rect x={-19} y={-9} width={38} height={18} rx={9} fill="#0b0f1a" stroke="#e2e8f0" strokeWidth={2.5} strokeDasharray={offline ? '4 3' : undefined} />
      <text className="cpu-badge-text" fill="#e2e8f0">CPU</text>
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
