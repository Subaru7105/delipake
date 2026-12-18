import { DELTA, DIRS, type Dir } from '@delipake/core';
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { AimControl } from '../game/controller';
import { playerStyle } from '../theme';

/** 方向ごとの状態：盤面の外は選べない、線がない方向は選べるが薄く表示する */
export interface DirAvailability {
  readonly inBounds: boolean;
  readonly open: boolean;
}

interface Props {
  /** 操作できないとき（他の人の手番・実行中）は null */
  aim: AimControl | null;
  available: Readonly<Record<Dir, DirAvailability>> | null;
  /** スティックの左に置く操作（手番終了など）。縦画面でもスクロールせずに届く位置 */
  controls?: ReactNode;
}

/** SVG 座標での大きさ */
const BASE_R = 56;
/** ノブを倒せる最大距離 */
const TRAVEL = 30;
/** 選んだ方向に倒したままにして見せる距離 */
const REST = 14;
/** これより小さい倒し方は無視する */
const DEADZONE = 12;
const KNOB_R = 22;
const MARK_DIST = 44;
/** viewBox の半径 */
const VIEW = BASE_R + 4;

const ROTATION: Record<Dir, number> = { N: 0, E: 90, S: 180, W: 270 };
export const DIR_LABEL: Record<Dir, string> = { N: '上', E: '右', S: '下', W: '左' };
const KEY_DIR: Record<string, Dir> = { ArrowUp: 'N', ArrowRight: 'E', ArrowDown: 'S', ArrowLeft: 'W' };

/**
 * 進行方向を選ぶアナログスティック。倒した方向（縦横の大きいほう）が進む方向になる。
 * 離すとノブは選んだ方向に少し倒れたまま残り、今の向きが一目で分かる。
 */
export function AimStick({ aim, available, controls }: Props) {
  const [knob, setKnob] = useState<{ x: number; y: number } | null>(null);
  const enabled = aim !== null;
  const color = aim ? playerStyle(aim.player).color : '#475569';

  const choose = (d: Dir) => {
    if (!aim || available?.[d].inBounds === false) return;
    if (d !== aim.dir) aim.set(d);
  };

  const track = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const scale = (VIEW * 2) / r.width;
    let x = (e.clientX - (r.left + r.width / 2)) * scale;
    let y = (e.clientY - (r.top + r.height / 2)) * scale;
    const dist = Math.hypot(x, y);
    if (dist > TRAVEL) {
      x = (x / dist) * TRAVEL;
      y = (y / dist) * TRAVEL;
    }
    setKnob({ x, y });
    if (dist < DEADZONE) return;
    choose(Math.abs(x) >= Math.abs(y) ? (x > 0 ? 'E' : 'W') : y > 0 ? 'S' : 'N');
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const d = KEY_DIR[e.key];
    if (!d) return;
    e.preventDefault();
    choose(d);
  };

  const rest = aim ? { x: DELTA[aim.dir].x * REST, y: DELTA[aim.dir].y * REST } : { x: 0, y: 0 };
  const pos = knob ?? rest;
  
  return (
    <div className={`stick ${enabled ? '' : 'off'}`}>
      <svg
        className="stick-pad"
        viewBox={`${-VIEW} ${-VIEW} ${VIEW * 2} ${VIEW * 2}`}
        role="group"
        tabIndex={enabled ? 0 : -1}
        aria-label={aim ? `進む方向：${DIR_LABEL[aim.dir]}（矢印キーでも選べます）` : '進む方向（自分の手番で選べます）'}
        aria-disabled={!enabled}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (!enabled || !e.isPrimary) return;
          // 指で触ったときはフォーカス枠を出さない（キーボードは Tab でフォーカス）
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          track(e);
        }}
        onPointerMove={(e) => knob && track(e)}
        onPointerUp={() => setKnob(null)}
        onPointerCancel={() => setKnob(null)}
      >
        <circle r={BASE_R} className="stick-base" stroke={color} />
        {DIRS.map((d) => {
          const a = available?.[d];
          if (a && !a.inBounds) return null;
          const selected = aim?.dir === d;
          return (
            <path
              key={d}
              d="M 0 -8 L 8 5 L -8 5 Z"
              transform={`rotate(${ROTATION[d]}) translate(0 ${-MARK_DIST})`}
              fill={selected ? color : 'none'}
              stroke={color}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeDasharray={a && !a.open && !selected ? '3 3' : undefined}
              opacity={selected ? 1 : a && !a.open ? 0.45 : 0.8}
            />
          );
        })}
        {enabled && (pos.x !== 0 || pos.y !== 0) ? (
          <line x1={0} y1={0} x2={pos.x} y2={pos.y} stroke={color} strokeWidth={10} strokeLinecap="round" opacity={0.35} />
        ) : null}
        <circle
          className={`stick-knob ${knob ? 'held' : ''}`}
          cx={pos.x}
          cy={pos.y}
          r={KNOB_R}
          fill={enabled ? color : '#334155'}
        />
      </svg>
      <div className="stick-side">
        <div className={`stick-label ${controls ? 'compact' : ''}`}>
          {aim ? (
            <>
              <span>
                進む方向 <strong style={{ color }}>{DIR_LABEL[aim.dir]}</strong>
              </span>
              {available && !available[aim.dir].open && <span className="stick-warn">今は線がありません</span>}
              {!controls && <span className="stick-note">他の人には見えません</span>}
            </>
          ) : (
            <span className="stick-note">自分の手番になると進む方向を選べます</span>
          )}
        </div>
        {controls}
      </div>
    </div>
  );
}
