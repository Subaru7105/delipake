import { DELTA, DIRS, EdgeIndex, edgeKey, inBounds, nodeKey, step, type Dir, type GameState, type PlayerId, type Point } from '@delipake/core';
import type { AimControl } from '../game/controller';
import { CELL, HIT_THICKNESS, NODE_R, allSlots, boardSize, toPx, type Slot } from '../geometry';
import { INITIAL_EDGE_COLOR, PLAYER_STYLES, playerStyle } from '../theme';
import type { PacketView } from '../game/view';
import { PacketSprite } from './PacketSprite';

interface Props {
  game: GameState;
  packets: readonly PacketView[];
  previews: ReadonlyMap<PlayerId, Point[]>;
  selection: Slot | null;
  selectionIsRemoval: boolean;
  activePlayer: PlayerId | null;
  interactive: boolean;
  onTapSlot: (slot: Slot) => void;
  /** 矢印（進行方向）の操作。この端末で選べるときだけ渡す。 */
  aim: AimControl | null;
}

/** 同じノードにいるパケットをずらして表示する */
const STACK_OFFSETS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-17, 0], [17, 0]],
  3: [[-17, -12], [17, -12], [0, 14]],
  4: [[-17, -14], [17, -14], [-17, 14], [17, 14]],
};

/** 進路予告の線が重ならないよう、プレイヤーごとに少しずらす */
const PREVIEW_SHIFT = [-6, -2, 2, 6];

export function Board(props: Props) {
  const { game, packets, previews, selection, selectionIsRemoval, activePlayer, interactive, onTapSlot, aim } = props;
  const { width, height } = boardSize(game.config);
  const slots = allSlots(game.config);
  const selectedKey = selection ? edgeKey(selection.a, selection.b) : null;

  const stacks = new Map<string, PacketView[]>();
  for (const p of packets) {
    const k = nodeKey(p.position);
    stacks.set(k, [...(stacks.get(k) ?? []), p]);
  }

  return (
    <svg className="board" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="ネットワーク盤面">
      <defs>
        {/* 水平・垂直の線は bbox の高さ/幅が0になり、objectBoundingBox 基準のフィルタだと消えてしまう */}
        <filter id="glow" filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        {/* 面積のある図形用（transform 内でも使える） */}
        <filter id="glow-box" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* 線を張れる場所（空き） */}
      <g stroke="#1f2a48" strokeWidth={3} strokeDasharray="4 8">
        {slots.map((s) => (
          <line key={edgeKey(s.a, s.b)} x1={toPx(s.a.x)} y1={toPx(s.a.y)} x2={toPx(s.b.x)} y2={toPx(s.b.y)} />
        ))}
      </g>

      {/* 通信経路 */}
      <g strokeLinecap="round">
        {game.edges.map((e) => {
          const key = edgeKey(e.a, e.b);
          const owned = e.owner !== null;
          const color = owned ? playerStyle(e.owner).color : INITIAL_EDGE_COLOR;
          const dim = selectedKey === key && selectionIsRemoval;
          return (
            <line
              key={key}
              x1={toPx(e.a.x)} y1={toPx(e.a.y)} x2={toPx(e.b.x)} y2={toPx(e.b.y)}
              stroke={color}
              strokeWidth={owned ? 9 : 7}
              opacity={dim ? 0.25 : 1}
              filter={owned ? 'url(#glow)' : undefined}
            />
          );
        })}
      </g>

      {/* 線の所有者記号（色に頼らない識別） */}
      <g>
        {game.edges
          .filter((e) => e.owner !== null)
          .map((e) => {
            const cx = (toPx(e.a.x) + toPx(e.b.x)) / 2;
            const cy = (toPx(e.a.y) + toPx(e.b.y)) / 2;
            const st = playerStyle(e.owner);
            return (
              <g key={edgeKey(e.a, e.b)} transform={`translate(${cx} ${cy})`}>
                <circle r={11} fill="#0b0f1a" stroke={st.color} strokeWidth={2} />
                <text className="edge-symbol" fill={st.color}>{st.symbol}</text>
              </g>
            );
          })}
      </g>

      {/* 選択中の編集 */}
      {selection && (
        <SelectionMark slot={selection} removal={selectionIsRemoval} color={playerStyle(activePlayer).color} />
      )}

      {/* ノード */}
      <g fill="#cbd5e1">
        {Array.from({ length: game.config.height }, (_, y) =>
          Array.from({ length: game.config.width }, (_, x) => (
            <circle key={`${x},${y}`} cx={toPx(x)} cy={toPx(y)} r={NODE_R} />
          )),
        )}
      </g>

      {/* サーバー */}
      <g>
        {game.servers.map((s) => {
          const st = playerStyle(s.player);
          const x = toPx(s.node.x);
          const y = toPx(s.node.y);
          return s.kind === 'destination' ? (
            <g key={`d-${s.player}`} transform={`translate(${x} ${y})`}>
              <rect x={-30} y={-30} width={60} height={60} rx={8} fill="#0f172a" stroke={st.color} strokeWidth={4} filter="url(#glow-box)" />
              <text className="server-symbol" fill={st.color}>{st.symbol}</text>
            </g>
          ) : (
            <circle key={`s-${s.player}`} cx={x} cy={y} r={27} fill="none" stroke={st.color} strokeWidth={3} strokeDasharray="6 5" />
          );
        })}
      </g>

      {/* 進路予告 */}
      <g fill="none" strokeLinecap="round" strokeLinejoin="round">
        {[...previews.entries()].map(([player, points]) => {
          const idx = PLAYER_STYLES.findIndex((p) => p.id === player);
          const shift = PREVIEW_SHIFT[idx] ?? 0;
          const st = playerStyle(player);
          const last = points.at(-1)!;
          return (
            <g key={player} opacity={activePlayer === player ? 1 : 0.7}>
              <polyline
                points={points.map((p) => `${toPx(p.x) + shift},${toPx(p.y) + shift}`).join(' ')}
                stroke={st.color}
                strokeWidth={4}
                strokeDasharray="10 8"
                className="preview-path"
              />
              <circle cx={toPx(last.x) + shift} cy={toPx(last.y) + shift} r={8} fill={st.color} />
            </g>
          );
        })}
      </g>

      {/* パケット */}
      <g>
        {packets.map((p) => {
          const stack = stacks.get(nodeKey(p.position)) ?? [p];
          const i = stack.indexOf(p);
          const [dx, dy] = STACK_OFFSETS[stack.length]?.[i] ?? [0, 0];
          const st = playerStyle(p.player);
          return (
            <g
              key={p.player}
              className="packet"
              style={{ transform: `translate(${toPx(p.position.x) + dx}px, ${toPx(p.position.y) + dy}px)` }}
            >
              {activePlayer === p.player && <circle className="active-ring" r={30} fill="none" stroke={st.color} strokeWidth={3} />}
              <PacketSprite tapeColor={st.color} pixel={3.5} />
              {p.status === 'delivered' && <Badge text="✓" color="#4ade80" />}
              {p.status === 'misdelivered' && <Badge text="?" color="#f87171" />}
            </g>
          );
        })}
      </g>

      {/* タップ判定（見た目より広い） */}
      {/* 矢印は線のタップ判定より手前に置く（パケットのすぐ周りは矢印が優先） */}
      {interactive && (
        <g>
          {slots.map((s) => {
            const horizontal = s.a.y === s.b.y;
            const x1 = toPx(Math.min(s.a.x, s.b.x));
            const y1 = toPx(Math.min(s.a.y, s.b.y));
            const len = CELL - NODE_R * 2;
            return (
              <rect
                key={edgeKey(s.a, s.b)}
                className="hit"
                x={horizontal ? x1 + NODE_R : x1 - HIT_THICKNESS / 2}
                y={horizontal ? y1 - HIT_THICKNESS / 2 : y1 + NODE_R}
                width={horizontal ? len : HIT_THICKNESS}
                height={horizontal ? HIT_THICKNESS : len}
                onClick={() => onTapSlot(s)}
              />
            );
          })}
        </g>
      )}

      {aim && <AimArrows game={game} aim={aim} packets={packets} />}
    </svg>
  );
}

/** 矢印の中心までの距離と大きさ */
const ARROW_DIST = 46;
const ARROW_HIT_R = 22;

/**
 * パケットの周りの4方向の矢印。選んだ方向は塗りつぶし、線がない方向は薄く表示する
 * （線がなくても選べる：他の人が線をつなぐのを見越すこともあるため）。
 */
function AimArrows({ game, aim, packets }: { game: GameState; aim: AimControl; packets: readonly PacketView[] }) {
  const packet = packets.find((p) => p.player === aim.player);
  if (!packet || packet.status === 'delivered') return null;
  const st = playerStyle(aim.player);
  const edges = new EdgeIndex(game.edges);
  const cx = toPx(packet.position.x);
  const cy = toPx(packet.position.y);
  return (
    <g className="aim">
      {DIRS.filter((d) => inBounds(game.config, step(packet.position, d))).map((d) => {
        const selected = d === aim.dir;
        const open = edges.has(packet.position, step(packet.position, d));
        const [dx, dy] = [DELTA[d].x, DELTA[d].y];
        const x = cx + dx * ARROW_DIST;
        const y = cy + dy * ARROW_DIST;
        return (
          <g
            key={d}
            className={`aim-arrow ${selected ? 'on' : ''}`}
            transform={`translate(${x} ${y}) rotate(${ROTATION[d]})`}
            onClick={() => aim.set(d)}
            role="button"
            aria-label={`${DIR_LABEL[d]}へ進む${selected ? '（選択中）' : ''}${open ? '' : '（線なし）'}`}
            aria-pressed={selected}
          >
            <circle r={ARROW_HIT_R} className="aim-hit" />
            <path
              d="M 0 -15 L 13 8 L -13 8 Z"
              fill={selected ? st.color : '#0b0f1a'}
              stroke={st.color}
              strokeWidth={3}
              strokeLinejoin="round"
              strokeDasharray={open || selected ? undefined : '4 4'}
              opacity={selected ? 1 : open ? 0.9 : 0.5}
              filter={selected ? 'url(#glow-box)' : undefined}
            />
          </g>
        );
      })}
    </g>
  );
}

const ROTATION: Record<Dir, number> = { N: 0, E: 90, S: 180, W: 270 };
const DIR_LABEL: Record<Dir, string> = { N: '上', E: '右', S: '下', W: '左' };

function SelectionMark({ slot, removal, color }: { slot: Slot; removal: boolean; color: string }) {
  const x1 = toPx(slot.a.x);
  const y1 = toPx(slot.a.y);
  const x2 = toPx(slot.b.x);
  const y2 = toPx(slot.b.y);
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;
  const markColor = removal ? '#f87171' : color;
  return (
    <g className="selection">
      <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={markColor} strokeWidth={10} strokeDasharray={removal ? '6 6' : undefined} opacity={0.9} filter="url(#glow)" />
      <circle cx={cx} cy={cy} r={16} fill="#0b0f1a" stroke={markColor} strokeWidth={3} />
      <text x={cx} y={cy} className="selection-symbol" fill={markColor}>{removal ? '×' : '+'}</text>
    </g>
  );
}

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <g transform="translate(18 -26)">
      <circle r={12} fill="#0b0f1a" stroke={color} strokeWidth={3} />
      <text className="badge-text" fill={color}>{text}</text>
    </g>
  );
}
