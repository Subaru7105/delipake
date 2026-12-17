import { memo } from 'react';

/**
 * 段ボール箱パケット（仮ドット絵、14×14）。1頭身。
 * 閉じた箱の上面と正面。梱包テープが上面を縦に、正面を横に巻いている。
 * O=輪郭 B=上面 K=クラフト地（正面） E=目 M=口 T=梱包テープ（プレイヤー色） W=配送ラベル
 */
const PIXELS = [
  '.OOOOOOOOOOOO.',
  'OBBBBBTTBBBBBO',
  'OBBBBBTTBBBBBO',
  'OOOOOOOOOOOOOO',
  'OKKKKKKKKKKKKO',
  'OKKEKKKKKKEKKO',
  'OKKEKKKKKKEKKO',
  'OKKKKKMMKKKKKO',
  'OTTTTTTTTTTTTO',
  'OKKKKKKKKKKKKO',
  'OKKKKKKKKWWWKO',
  'OKKKKKKKKWWWKO',
  'OOOOOOOOOOOOOO',
  '.OO........OO.',
];

const PALETTE: Record<string, string> = {
  O: '#3b2414',
  B: '#e3b57e',
  K: '#c8955a',
  E: '#1a120b',
  M: '#5a3a1e',
  W: '#f3ecd9',
};

export const SPRITE_W = PIXELS[0]!.length;
export const SPRITE_H = PIXELS.length;

interface Props {
  tapeColor: string;
  /** 1ドットの大きさ（SVG単位） */
  pixel?: number;
}

/** 原点を中心に描画する */
export const PacketSprite = memo(function PacketSprite({ tapeColor, pixel = 4 }: Props) {
  const ox = (-SPRITE_W * pixel) / 2;
  const oy = (-SPRITE_H * pixel) / 2;
  const rects: JSX.Element[] = [];
  PIXELS.forEach((row, y) => {
    [...row].forEach((c, x) => {
      if (c === '.') return;
      const fill = c === 'T' ? tapeColor : PALETTE[c];
      rects.push(
        <rect key={`${x},${y}`} x={ox + x * pixel} y={oy + y * pixel} width={pixel} height={pixel} fill={fill} />,
      );
    });
  });
  return <g shapeRendering="crispEdges">{rects}</g>;
});
