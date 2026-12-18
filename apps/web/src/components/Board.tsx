import {
  EdgeIndex,
  edgeKey,
  edgesWithTurnEdits,
  layersOf,
  nodeKey,
  step,
  type Dir,
  type GameState,
  type PlayerId,
  type Point,
} from '@delipake/core';
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { NODE_R, allSlots, boardSize, toPx, type Slot } from '../geometry';
import { INITIAL_EDGE_COLOR, PLAYER_STYLES, playerStyle } from '../theme';
import type { PacketView } from '../game/view';
import { PacketSprite } from './PacketSprite';
import {
  bubbleFor,
  dragTarget,
  fitBubble,
  MOVE_TOL,
  normalizeSlot,
  pressTarget,
  sameSlot,
  type BubbleSide,
  type Drag,
  type Gesture,
} from './board/hitTest';
import { AimArrow, Badge, DraftMark, DragLine, LayerCount } from './board/parts';

export type { Drag } from './board/hitTest';

interface Props {
  game: GameState;
  packets: readonly PacketView[];
  previews: ReadonlyMap<PlayerId, Point[]>;
  activePlayer: PlayerId | null;
  interactive: boolean;
  /** 点から隣の点へなぞり終えたとき（線をつなぐ） */
  onDraw: (slot: Slot) => void;
  /** 線を選んで吹き出しの「切る」を押したとき（切る予定にする／取りやめる） */
  onCut: (slot: Slot) => void;
  /**
   * この端末の自分が選んでいる進む方向。パケットの外側に光る矢印で示す（本人にしか見えない）。
   * 選べないとき（実行中など）は null
   */
  aim?: { readonly player: PlayerId; readonly dir: Dir } | null;
  /** 横長の盤面で、見える範囲に入れておく点（自分のパケット）。外に出そうになったら自動でスクロールする */
  follow?: Point | null;
  /**
   * 開始時の演出：自分の宛先（goal）まで盤面を流して光らせ、自分のパケット（home）へ戻る。
   * id が変わるたびに1回行う。盤面に触れたら止める
   */
  tour?: { readonly id: number; readonly player: PlayerId; readonly goal: Point; readonly home: Point } | null;
  /** 遊び方の図解用：操作しなくても、なぞり中の線・選んだ線と吹き出しを表示する */
  demo?: { readonly drag?: Drag | null; readonly selected?: Slot | null };
  /** 追加のクラス（図解用の小さな盤面など） */
  className?: string;
}

/** 同じノードにいるパケットをずらして表示する */
const STACK_OFFSETS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-17, 0], [17, 0]],
  3: [[-17, -12], [17, -12], [0, 14]],
  4: [[-17, -14], [17, -14], [-17, 14], [17, 14]],
};

/**
 * 盤面を表示するときの最小の倍率（画面の px / SVG の単位）。1マス = CELL なので、1マスは最小 56px。
 * 画面が狭いとき（縦向きのスマホ）は盤面をこれ以上縮めず、横スクロールで見る。
 */
const MIN_SCALE = 0.56;
/** 自動スクロールで、追いかける点の周りに残す余白（px） */
const FOLLOW_MARGIN = 70;
/** 開始時の演出：流し始めるまで・宛先で止まる長さ・戻ってから光を消すまで（ms） */
const TOUR_START_MS = 400;
const TOUR_HOLD_MS = 2000;
const TOUR_RETURN_MS = 700;

/** 進路予告の線が重ならないよう、プレイヤーごとに少しずらす */
const PREVIEW_SHIFT = [-6, -2, 2, 6];

/**
 * 盤面。手番の残り時間などで親が0.1秒ごとに描き直されても、盤面の内容が変わらなければ描き直さない（memo）。
 */
export const Board = memo(function Board(props: Props) {
  const { game, packets, previews, activePlayer, interactive, onDraw, onCut } = props;
  const { width, height } = boardSize(game.config);
  const slots = allSlots(game.config);
  const { adds: draftAdds, removes: draftRemoves } = game.phase === 'edit' ? game.turnEdits : NO_DRAFT;
  const removeKeys = new Set(draftRemoves.map(([a, b]) => edgeKey(a, b)));
  const existingKeys = new Set(game.edges.map((e) => edgeKey(e.a, e.b)));
  const draftColor = playerStyle(activePlayer).color;

  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  /** 何もない所からのドラッグで盤面を横に動かす（押した位置とその時のスクロール位置） */
  const pan = useRef<{ x: number; left: number } | null>(null);
  /** 左右にまだ盤面が続いているか（端を暗くして知らせる） */
  const [more, setMore] = useState({ left: false, right: false });
  const updateMore = () => {
    const el = scrollRef.current;
    if (!el) return;
    const next = { left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 };
    setMore((cur) => (cur.left === next.left && cur.right === next.right ? cur : next));
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateMore();
    const ro = new ResizeObserver(updateMore);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 開始時の演出：宛先まで流して光らせ、自分のパケットへ戻る（盤面全体が見えていれば光らせるだけ）
  const tour = props.tour ?? null;
  const [touring, setTouring] = useState<PlayerId | null>(null);
  const tourTimers = useRef<number[]>([]);
  const stopTour = () => {
    tourTimers.current.forEach((t) => clearTimeout(t));
    tourTimers.current = [];
    setTouring(null);
  };
  useEffect(() => {
    if (!tour) return;
    const el = scrollRef.current;
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const scrollTo = (p: Point) => {
      if (!el || el.scrollWidth <= el.clientWidth) return;
      const x = (toPx(p.x) / width) * el.scrollWidth;
      el.scrollTo({ left: x - el.clientWidth / 2, behavior: smooth ? 'smooth' : 'auto' });
    };
    setTouring(tour.player);
    tourTimers.current = [
      window.setTimeout(() => scrollTo(tour.goal), TOUR_START_MS),
      window.setTimeout(() => scrollTo(tour.home), TOUR_START_MS + TOUR_HOLD_MS),
      window.setTimeout(() => setTouring(null), TOUR_START_MS + TOUR_HOLD_MS + TOUR_RETURN_MS),
    ];
    return stopTour;
  }, [tour?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 追いかける点（自分のパケット）が見える範囲の外に出そうなら、そこまでスクロールする
  const follow = props.follow ?? null;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !follow || el.scrollWidth <= el.clientWidth) return;
    const x = (toPx(follow.x) / width) * el.scrollWidth;
    if (x >= el.scrollLeft + FOLLOW_MARGIN && x <= el.scrollLeft + el.clientWidth - FOLLOW_MARGIN) return;
    el.scrollTo({ left: x - el.clientWidth / 2, behavior: 'smooth' });
  }, [follow?.x, follow?.y, width]); // eslint-disable-line react-hooks/exhaustive-deps
  const [drag, setDrag] = useState<Drag | null>(null);
  /** タップで選んだ線。横に「切る」の吹き出しを出す */
  const [selected, setSelected] = useState<Slot | null>(null);

  const reset = () => {
    gesture.current = null;
    setDrag(null);
  };
  // 手番が終わったら操作の途中でも取りやめる
  useEffect(() => {
    if (!interactive) {
      reset();
      setSelected(null);
    }
  }, [interactive]);
  // 下書きが変わったら（切った・つないだ・↶↷）選択を解く
  const draftKey = `${draftAdds.map(([a, b]) => edgeKey(a, b)).join(',')}/${[...removeKeys].join(',')}`;
  // オンラインでは受信のたびに配列が作り直されるので、中身で比べる
  const edgesKey = game.edges.map((e) => edgeKey(e.a, e.b)).join(';');
  useEffect(() => setSelected(null), [draftKey, edgesKey]);
  useEffect(() => () => reset(), []);

  const toSvg = (e: PointerEvent) => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary) return;
    stopTour();
    pan.current = null;
    // 操作できないときは盤面を動かすだけ（指なら、ブラウザの横スクロールにまかせる）
    if (!interactive) {
      if (e.pointerType !== 'touch' && scrollRef.current) {
        pan.current = { x: e.clientX, left: scrollRef.current.scrollLeft };
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      return;
    }
    const at = toSvg(e);
    if (!at) return;
    // 線のある場所も、線のない格子もタップで選べる（吹き出しで「切る」「つなぐ」）
    const { node, slot } = pressTarget(game.config, slots, at);

    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    reset();
    gesture.current = { start: at, node, slot };
    // 点から始めなければ、ドラッグで盤面を横に動かす
    if (!node && scrollRef.current) pan.current = { x: e.clientX, left: scrollRef.current.scrollLeft };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    const p = pan.current;
    if (p && scrollRef.current && (!gesture.current || Math.abs(e.clientX - p.x) >= MOVE_TOL || !interactive)) {
      if (Math.abs(e.clientX - p.x) >= MOVE_TOL) {
        // 動いたらタップではない
        gesture.current = null;
        setSelected(null);
      }
      scrollRef.current.scrollLeft = p.left - (e.clientX - p.x);
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const at = toSvg(e);
    if (!at) return;
    if (!drag && Math.hypot(at.x - g.start.x, at.y - g.start.y) < MOVE_TOL) return;
    // 動いたらタップではない。点から始めていればなぞる操作
    setSelected(null);
    if (!g.node) {
      gesture.current = null;
      return;
    }
    setDrag({ from: g.node, at, to: dragTarget(game, g.node, at) });
  };

  const onPointerUp = () => {
    pan.current = null;
    const g = gesture.current;
    const done = drag?.to ? normalizeSlot(drag.from, drag.to) : null;
    const tapped = g && !drag;
    reset();
    if (done) onDraw(done);
    // タップ：線の近くなら選ぶ（同じ線をもう一度タップすると解除）。線のない所なら選択を解く
    else if (tapped) setSelected((cur) => (g.slot && !(cur && sameSlot(cur, g.slot)) ? g.slot : null));
  };

  // 図解では操作の代わりに demo の内容を表示する
  const shownSelected = interactive ? selected : (props.demo?.selected ?? null);
  const shownDrag = drag ?? props.demo?.drag ?? null;
  const bubble = shownSelected ? bubbleFor(game, shownSelected, draftAdds, draftRemoves) : null;

  // 吹き出しは実際の大きさを測り、盤面からはみ出さないよう反対側に出すか横にずらす（描画前に直すのでちらつかない）
  const bubbleRef = useRef<HTMLDivElement>(null);
  const bubbleKey = bubble ? `${bubble.x},${bubble.y},${bubble.side},${bubble.actions.map((a) => a.label).join('/')}` : null;
  const [fit, setFit] = useState<{ key: string; side: BubbleSide; shift: number } | null>(null);
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    const box = el?.offsetParent as HTMLElement | null | undefined;
    const view = scrollRef.current;
    if (!bubble || !bubbleKey || !el || !box || !view) return;
    // 横スクロールしているときは、見えている範囲に収める
    const anchor = {
      x: (bubble.x / width) * box.clientWidth - view.scrollLeft,
      y: (bubble.y / height) * box.clientHeight,
    };
    const next = fitBubble(bubble.side, anchor, { w: el.offsetWidth, h: el.offsetHeight }, view.clientWidth);
    setFit((cur) =>
      cur?.key === bubbleKey && cur.side === next.side && cur.shift === next.shift ? cur : { key: bubbleKey, ...next },
    );
  }, [bubbleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const placed = bubble && fit?.key === bubbleKey ? fit : null;

  // 進む方向の矢印：その方向に（下書きを反映して）線があれば光らせ、なければ点線にする
  const aim = props.aim ?? null;
  const aimPacket = aim ? packets.find((p) => p.player === aim.player && p.status !== 'delivered') : undefined;
  const aimOpen =
    aim && aimPacket
      ? new EdgeIndex(game.phase === 'edit' ? edgesWithTurnEdits(game) : game.edges).has(
          aimPacket.position,
          step(aimPacket.position, aim.dir),
        )
      : false;

  const stacks = new Map<string, PacketView[]>();
  for (const p of packets) {
    const k = nodeKey(p.position);
    stacks.set(k, [...(stacks.get(k) ?? []), p]);
  }

  return (
    <div className={`board-view ${more.left ? 'more-left' : ''} ${more.right ? 'more-right' : ''}`}>
    {/* 左右にまだ盤面が続くときの「‹ ›」。押すと画面の8割ぶん動く（ドラッグでも動かせる） */}
    {(['left', 'right'] as const).map((side) =>
      more[side] ? (
        <button
          key={side}
          type="button"
          className={`board-more ${side}`}
          aria-label={side === 'left' ? '盤面の左を見る' : '盤面の右を見る'}
          onClick={() => {
            const el = scrollRef.current;
            if (el) el.scrollBy({ left: (side === 'left' ? -0.8 : 0.8) * el.clientWidth, behavior: 'smooth' });
          }}
        >
          {side === 'left' ? '‹' : '›'}
        </button>
      ) : null,
    )}
    <div className="board-scroll" ref={scrollRef} onScroll={updateMore}>
    <div className="board-canvas" style={{ minWidth: `${Math.round(width * MIN_SCALE)}px` }}>
    <svg
      ref={svgRef}
      className={`board ${interactive ? 'editable' : ''} ${drag ? 'dragging' : ''} ${props.className ?? ''}`}
      viewBox={`0 0 ${width} ${height}`}
      style={{ aspectRatio: `${width} / ${height}` }}
      role="img"
      aria-label="ネットワーク盤面"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={reset}
      onContextMenu={(e) => e.preventDefault()}
    >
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
          const layers = layersOf(e);
          // 重ね塗りした線は切っても1回分残るので、消える表示にはしない
          const removing = removeKeys.has(key) && layers === 1;
          const xy = { x1: toPx(e.a.x), y1: toPx(e.a.y), x2: toPx(e.b.x), y2: toPx(e.b.y) };
          return (
            <g key={key}>
              {/* 重ね塗り：重なりの数だけ太い縁取りを付ける */}
              {layers > 1 && (
                <line {...xy} className="edge-layers" stroke={color} strokeWidth={9 + 8 * (layers - 1)} opacity={0.3} />
              )}
              <line
                {...xy}
                className={removing ? 'edge-removing' : undefined}
                stroke={color}
                strokeWidth={owned ? 9 : 7}
                opacity={removing ? 0.25 : 1}
                strokeDasharray={removing ? '10 8' : undefined}
                filter={owned && !removing ? 'url(#glow)' : undefined}
              />
            </g>
          );
        })}
        {/* この手番でつなぐ線（下書き）。手番終了で確定する */}
        {draftAdds.map(([a, b]) => (
          <line
            key={edgeKey(a, b)}
            className="edge-draft"
            x1={toPx(a.x)} y1={toPx(a.y)} x2={toPx(b.x)} y2={toPx(b.y)}
            stroke={draftColor}
            strokeWidth={9}
            filter="url(#glow)"
          />
        ))}
      </g>

      {/* 線の所有者記号（色に頼らない識別） */}
      <g>
        {game.edges
          .filter((e) => (e.owner !== null || layersOf(e) > 1) && !removeKeys.has(edgeKey(e.a, e.b)))
          .map((e) => {
            const cx = (toPx(e.a.x) + toPx(e.b.x)) / 2;
            const cy = (toPx(e.a.y) + toPx(e.b.y)) / 2;
            const color = e.owner !== null ? playerStyle(e.owner).color : INITIAL_EDGE_COLOR;
            const layers = layersOf(e);
            return (
              <g key={edgeKey(e.a, e.b)} transform={`translate(${cx} ${cy})`}>
                <circle r={11} fill="#0b0f1a" stroke={color} strokeWidth={2} />
                <text className="edge-symbol" fill={color}>{e.owner !== null ? playerStyle(e.owner).symbol : ''}</text>
                {layers > 1 && <LayerCount count={layers} color={color} />}
              </g>
            );
          })}
      </g>

      {/* タップで選んだ線 */}
      {shownSelected && (
        <line
          className="edge-selected"
          x1={toPx(shownSelected.a.x)} y1={toPx(shownSelected.a.y)} x2={toPx(shownSelected.b.x)} y2={toPx(shownSelected.b.y)}
          pointerEvents="none"
        />
      )}

      {/* 下書きの印：つなぐ線は ＋、重ね塗りは 重、切る線は × */}
      {draftAdds.map((p) => (
        <DraftMark
          key={edgeKey(p[0], p[1])}
          pair={p}
          color={draftColor}
          text={existingKeys.has(edgeKey(p[0], p[1])) ? '重' : '+'}
        />
      ))}
      {draftRemoves.map((p) => (
        <DraftMark key={edgeKey(p[0], p[1])} pair={p} color="#f87171" text="×" />
      ))}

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
              {touring === s.player && (
                <g className="goal-callout" pointerEvents="none">
                  <rect className="goal-ring" x={-40} y={-40} width={80} height={80} rx={12} fill="none" stroke={st.color} strokeWidth={4} />
                  <g transform={`translate(${s.node.x >= game.config.width / 2 ? -100 : 100} 0)`}>
                    <rect x={-50} y={-20} width={100} height={40} rx={20} fill={st.color} />
                    <text className="goal-text">ゴール</text>
                  </g>
                </g>
              )}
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
              {aim && p === aimPacket && <AimArrow dir={aim.dir} color={st.color} open={aimOpen} />}
              <PacketSprite tapeColor={st.color} pixel={3.5} />
              {p.status === 'delivered' && <Badge text="✓" color="#4ade80" />}
              {p.status === 'misdelivered' && <Badge text="?" color="#f87171" />}
            </g>
          );
        })}
      </g>

      {shownDrag && <DragLine drag={shownDrag} color={draftColor} />}
    </svg>
    {bubble && shownSelected && (
      <div
        ref={bubbleRef}
        className={`edge-bubble ${placed?.side ?? bubble.side}`}
        style={{
          left: `${(bubble.x / width) * 100}%`,
          top: `${(bubble.y / height) * 100}%`,
          ['--shift' as string]: `${placed?.shift ?? 0}px`,
        }}
        aria-hidden={interactive ? undefined : true}
      >
        {bubble.actions.map((a) => (
          <button
            key={a.label}
            type="button"
            className={a.tone}
            tabIndex={interactive ? undefined : -1}
            onClick={() => {
              if (!interactive) return;
              setSelected(null);
              navigator.vibrate?.(15);
              if (a.kind === 'draw') onDraw(shownSelected);
              else onCut(shownSelected);
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
    )}
    </div>
    </div>
    </div>
  );
});

const NO_DRAFT = { adds: [], removes: [] } as const;
