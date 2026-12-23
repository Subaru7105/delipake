import {
  checkpointsOf,
  EMPTY_BUILD,
  edgeKey,
  knownTraps,
  nodeKey,
  raceOwner,
  samePoint,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceState,
  type RaceTrap,
  type RaceVirus,
  VIRUS_LAYER,
} from '@delipake/core';
import { memo, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { NODE_R, allSlots, boardSize, toPx, type Slot } from '../geometry';
import { INITIAL_EDGE_COLOR, PLAYER_STYLES, playerStyle } from '../theme';
import { PacketSprite } from '../components/PacketSprite';
import { feelSnap } from '../feel/feel';
import {
  fitBubble,
  MOVE_TOL,
  pressTarget,
  sameSlot,
  type BubbleSide,
  type Drag,
  type Gesture,
} from '../components/board/hitTest';
import { Badge, CpuBadge, DraftMark, DragLine, LayerCount, ShieldBadge, SignatureBadge, VpnBadge } from '../components/board/parts';
import {
  bubbleSide,
  draftTrap,
  followPointer,
  followStroke,
  raceBubbleActions,
  trapBubbleActions,
  truncateRoute,
  type RaceBubbleAction,
} from './draft';

export type RaceBoardMode = 'build' | 'route' | 'view';

export interface RacePacketView {
  readonly player: PlayerId;
  readonly position: Point;
  readonly finished: boolean;
  /** 実行中、トラップを踏んで止まった */
  readonly trapped?: boolean;
}

interface Props {
  race: RaceState;
  packets: readonly RacePacketView[];
  /** この端末のプレイヤー（下書き・道・経由地点の✓はこの人の分を出す） */
  me: PlayerId | null;
  /** build：線をつなぐ・回収する・トラップを仕掛ける／route：道を描く／view：見るだけ */
  mode: RaceBoardMode;
  /** 自分の構築の下書き */
  build: RaceBuild | null;
  /** 自分の道（現在地から始まる点列） */
  route: readonly Point[] | null;
  /** 実行中に見せる全員の道 */
  routes?: ReadonlyMap<PlayerId, readonly Point[]> | null;
  /** 盤面のトラップ（省略なら race.traps）。me に見えるものだけを表示する */
  traps?: readonly RaceTrap[];
  /** ウイルス（省略なら race.viruses） */
  viruses?: readonly RaceVirus[];
  /** 危ない範囲（ウイルスから回線で数歩以内の点と、その歩数）。ルート決定中に出す */
  danger?: ReadonlyMap<string, number> | null;
  /** ウイルスにぶつかって再送になる人（実行中） */
  infected?: readonly PlayerId[];
  /** 盾を持っている人 */
  shields?: readonly PlayerId[];
  /** 盾でウイルスを防いだ人（実行中） */
  shielded?: readonly PlayerId[];
  /** まだ使っていない電子署名を持っている人 */
  signatures?: readonly PlayerId[];
  /** 電子署名で検問を素通りした人（実行中） */
  signed?: readonly PlayerId[];
  /** まだ VPN を使っていない人 */
  vpns?: readonly PlayerId[];
  /** 今の歩で、自分の VPN の線の上を進んだ人（特急の演出） */
  express?: readonly PlayerId[];
  /** CPUが操作している人（オンライン対戦のCPUの席と、回線が切れてCPUに切り替わった人） */
  cpu?: readonly PlayerId[];
  /** 回線が切れて、CPUが代わりに操作している人 */
  offline?: readonly PlayerId[];
  onDraw: (slot: Slot) => void;
  /** 一筆書きの構築：なぞり始めの下書きに、なぞった点の列を反映する（なぞっている間、何度も呼ぶ） */
  onStroke?: (base: RaceBuild, path: readonly Point[], noStock: boolean) => void;
  /** 一筆書きの構築を終えた */
  onStrokeEnd?: (base: RaceBuild) => void;
  onCancelAdds: () => void;
  onTrap: (at: Point) => void;
  onRoute: (route: Point[]) => void;
  /** 見える範囲に入れておく点（自分のパケット）。外に出そうになったら自動でスクロールする */
  follow?: Point | null;
  /** 開始時の演出：ゴールまで流して見せてから、自分のパケット（home）へ戻る。id が変わるたびに1回 */
  tour?: { readonly id: number; readonly goal: Point; readonly home: Point } | null;
  /** 自分のコマから出す短い吹き出し（id が変わるたびに出し直し、ms かけて消える） */
  packetNote?: { readonly id: number; readonly text: string; readonly ms: number } | null;
  /** 実行で、道どおり進めた人（happy：♪）と、途中で止められた人（grumpy：もやもや）。コマの横に吹き出しで出す */
  moods?: ReadonlyMap<PlayerId, Mood> | null;
  /** チュートリアルの練習試合：次に押してほしい点を光らせる */
  hint?: Point | null;
  /** 図解用：操作しなくても、なぞり中の線・選んだ線（点）と吹き出しを表示する */
  demo?: { readonly drag?: Drag | null; readonly selected?: Slot | null; readonly selectedNode?: Point | null };
  /** 実行中の出来事が起きた点に出す輪（useBoardEvents）。自分が関わる出来事（mine）は太く大きく */
  pings?: readonly { readonly id: number; readonly kind: string; readonly at: Point; readonly mine: boolean }[];
  className?: string;
}

const STACK_OFFSETS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-17, 0], [17, 0]],
  3: [[-17, -12], [17, -12], [0, 14]],
  4: [[-17, -14], [17, -14], [-17, 14], [17, 14]],
};
/** 盤面の最小の倍率（1マス最小56px）。狭い画面では横スクロールで見る */
const MIN_SCALE = 0.56;
const FOLLOW_MARGIN = 70;
const TOUR_START_MS = 400;
const TOUR_HOLD_MS = 1800;
const TOUR_RETURN_MS = 700;
/** 道どうしが重ならないよう、プレイヤーごとに少しずらす */
const ROUTE_SHIFT = [-7, -2, 3, 8];
const SECTION_NAMES = ['1st', '2nd', '3rd', '4th', '5th'];
/** 点をタップしたとみなす、点の中心からの距離（これより外なら線を選ぶ） */
const NODE_TAP_R = 26;
/** ウイルスが張った線の色と、とぎれとぎれの模様 */
const VIRUS_LINE_COLOR = '#ff3b6b';
const VIRUS_LINE_DASH = '18 6 4 6';
/** 安全地帯（中継局・宛先）の枠の半分の大きさ。隣の点の枠とは重ならない */
const SAFE_R = 43;
/**
 * ルートを描きながら矢印が見えている範囲の端に着き、指がさらに先へ行こうとしているとき：
 * この時間とどまってから盤面を送り始める（反応が早すぎると誤操作になるので、わざと遅らせる）
 */
const EDGE_DWELL_MS = 350;
/** 端とみなす幅（見えている盤面の左右の端から、画面上の px） */
const EDGE_ZONE_PX = 56;
/** 送る速さ（画面上の px／秒） */
const EDGE_SCROLL_SPEED = 300;
/** ホイールが行単位で届くときの1行の幅（px） */
const WHEEL_LINE_PX = 40;

type Selection = { readonly kind: 'slot'; readonly slot: Slot } | { readonly kind: 'node'; readonly at: Point };

export const RaceBoard = memo(function RaceBoard(props: Props) {
  const { race, packets, me, mode, onDraw, onCancelAdds, onTrap, onRoute } = props;
  const build = mode === 'build' ? props.build : null;
  const { width, height } = boardSize(race.config);
  const slots = allSlots(race.config);
  const draftAdds = build?.adds ?? [];
  // 下書きの VPN：つなぐ線すべてと、なぞった初期線
  const draftVpn = build?.vpn !== undefined ? [...draftAdds, ...build.vpn] : [];
  const myColor = playerStyle(me).color;
  const myPacket = packets.find((p) => p.player === me);
  const dashes = useDashes(packets);

  const svgRef = useRef<SVGSVGElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  /** 道を描いている最中の道（親の再描画を待たずに続けられるよう、ここに持つ） */
  const drawing = useRef<Point[] | null>(null);
  /** 一筆書きで線をつないでいる最中の、なぞり始めの下書きと、なぞった点の列 */
  const stroke = useRef<{ base: RaceBuild; path: Point[] } | null>(null);
  /** 横スクロールの状態：左右にまだ続くか、見えている範囲（全体に対する割合） */
  const [more, setMore] = useState({ left: false, right: false, start: 0, size: 1 });
  const updateMore = () => {
    const el = scrollRef.current;
    if (!el) return;
    const next = {
      left: el.scrollLeft > 2,
      right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2,
      start: el.scrollWidth > 0 ? el.scrollLeft / el.scrollWidth : 0,
      size: el.scrollWidth > 0 ? Math.min(1, el.clientWidth / el.scrollWidth) : 1,
    };
    setMore((cur) =>
      cur.left === next.left && cur.right === next.right && Math.abs(cur.start - next.start) < 1e-4 && cur.size === next.size
        ? cur
        : next,
    );
  };
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateMore();
    const ro = new ResizeObserver(updateMore);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scrollToX = (x: number, smooth = true) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    const px = (toPx(x) / width) * el.scrollWidth;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ left: px - el.clientWidth / 2, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  };

  // 開始時の演出：ゴールまで流して光らせ、自分のパケットへ戻る
  const tour = props.tour ?? null;
  const [touring, setTouring] = useState(false);
  const tourTimers = useRef<number[]>([]);
  const stopTour = () => {
    tourTimers.current.forEach((t) => clearTimeout(t));
    tourTimers.current = [];
    setTouring(false);
  };
  useEffect(() => {
    if (!tour) return;
    setTouring(true);
    tourTimers.current = [
      window.setTimeout(() => scrollToX(tour.goal.x), TOUR_START_MS),
      window.setTimeout(() => scrollToX(tour.home.x), TOUR_START_MS + TOUR_HOLD_MS),
      window.setTimeout(() => setTouring(false), TOUR_START_MS + TOUR_HOLD_MS + TOUR_RETURN_MS),
    ];
    return stopTour;
  }, [tour?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const follow = props.follow ?? null;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !follow || el.scrollWidth <= el.clientWidth) return;
    const x = (toPx(follow.x) / width) * el.scrollWidth;
    if (x >= el.scrollLeft + FOLLOW_MARGIN && x <= el.scrollLeft + el.clientWidth - FOLLOW_MARGIN) return;
    scrollToX(follow.x);
  }, [follow?.x, follow?.y, width]); // eslint-disable-line react-hooks/exhaustive-deps

  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  /** 道を描いている最中の指の位置と、端での自動送りの状態 */
  const pointer = useRef<{ clientX: number; clientY: number } | null>(null);
  const edge = useRef<{ raf: number; since: number | null; last: number; carry: number } | null>(null);
  const reset = () => {
    gesture.current = null;
    drawing.current = null;
    stroke.current = null;
    pointer.current = null;
    if (edge.current) cancelAnimationFrame(edge.current.raf);
    edge.current = null;
    setDrag(null);
  };
  useEffect(() => {
    reset();
    setSelected(null);
  }, [mode]);
  const draftKey = `${draftAdds.map(([a, b]) => edgeKey(a, b)).join(',')}/${build?.trap === undefined ? '-' : build.trap ? nodeKey(build.trap) : 'x'}`;
  const edgesKey = race.edges.map((e) => `${edgeKey(e.a, e.b)}:${e.layers.join('.')}`).join(';');
  useEffect(() => setSelected(null), [draftKey, edgesKey]);
  useEffect(() => () => reset(), []);

  // PC：盤面の上でマウスのホイールを回すと、盤面を横に送る（端まで来たら、ページのスクロールに任せる）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || el.scrollWidth <= el.clientWidth) return;
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (d === 0) return;
      const max = el.scrollWidth - el.clientWidth;
      if ((d < 0 && el.scrollLeft <= 0) || (d > 0 && el.scrollLeft >= max - 1)) return;
      e.preventDefault();
      stopTour();
      // 行単位・ページ単位の環境（一部のマウス設定）では px に直す
      el.scrollLeft += e.deltaMode === 1 ? d * WHEEL_LINE_PX : e.deltaMode === 2 ? d * el.clientWidth : d;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const toSvg = (e: { clientX: number; clientY: number }) => {
    const ctm = svgRef.current?.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

  // 道や線をなぞっている最中、先端と指が見えている範囲の端にしばらくとどまったら、盤面をその向きへ送る
  const edgeSide = (): -1 | 1 | 0 => {
    const el = scrollRef.current;
    const svg = svgRef.current;
    const p = pointer.current;
    const head = drawing.current?.at(-1) ?? stroke.current?.path.at(-1);
    if (!el || !svg || !p || !head || el.scrollWidth <= el.clientWidth) return 0;
    const box = el.getBoundingClientRect();
    const view = svg.getBoundingClientRect();
    const scale = view.width / width;
    const hx = view.left + toPx(head.x) * scale;
    const zone = EDGE_ZONE_PX + (toPx(1) - toPx(0)) * scale;
    if (p.clientX >= box.right - EDGE_ZONE_PX && hx >= box.right - zone && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) return 1;
    if (p.clientX <= box.left + EDGE_ZONE_PX && hx <= box.left + zone && el.scrollLeft > 1) return -1;
    return 0;
  };
  const extendTo = (p: { clientX: number; clientY: number }) => {
    const at = toSvg(p);
    if (!at || !drawing.current) return;
    const next = followPointer(race, drawing.current, at, me);
    if (next.length !== drawing.current.length || next.some((q, i) => nodeKey(q) !== nodeKey(drawing.current![i]!))) {
      drawing.current = next;
      onRoute(next);
    }
  };
  /** 一筆書きの構築を指の位置までのばす（手持ちが尽きたら、そこで止まる） */
  const extendStroke = (p: { clientX: number; clientY: number }) => {
    const at = toSvg(p);
    const st = stroke.current;
    if (!at || !st || !me) return;
    const { path, noStock } = followStroke(race, me, st.base, st.path, at);
    const changed = path.length !== st.path.length || path.some((q, i) => nodeKey(q) !== nodeKey(st.path[i]!));
    if (changed) {
      // のばしたら、カチッ
      if (path.length > st.path.length) feelSnap();
      st.path = path;
      props.onStroke?.(st.base, path, noStock);
    } else if (noStock) props.onStroke?.(st.base, path, true);
    const head = path.at(-1)!;
    setDrag({ from: head, at, to: null });
  };
  const extend = (p: { clientX: number; clientY: number }) => (stroke.current ? extendStroke(p) : extendTo(p));
  const edgeTick = useRef<(now: number) => void>(() => {});
  edgeTick.current = (now) => {
    const st = edge.current;
    if (!st) return;
    const dt = Math.min(50, now - st.last);
    st.last = now;
    const side = edgeSide();
    if (side === 0) {
      st.since = null;
      st.carry = 0;
    } else if (st.since === null) st.since = now;
    else if (now - st.since >= EDGE_DWELL_MS) {
      const el = scrollRef.current!;
      st.carry += (side * EDGE_SCROLL_SPEED * dt) / 1000;
      const step = Math.trunc(st.carry);
      if (step !== 0) {
        el.scrollLeft += step;
        st.carry -= step;
        // 指の下を盤面が流れるので、矢印もついていく（線がなくて進めなければ、矢印が端から離れて止まる）
        if (pointer.current) extend(pointer.current);
      }
    }
    st.raf = requestAnimationFrame((t) => edgeTick.current(t));
  };
  const startEdge = () => {
    stopEdge();
    const now = performance.now();
    edge.current = { raf: requestAnimationFrame((t) => edgeTick.current(t)), since: null, last: now, carry: 0 };
  };
  const stopEdge = () => {
    if (edge.current) cancelAnimationFrame(edge.current.raf);
    edge.current = null;
  };

  // iPhone の Safari は、touch-action: none だけでは、盤面をなぞる指の動きでページを引っぱって更新してしまう
  // （下へなぞるとタイトルに戻る）。React のタッチは passive で止められないので、なぞれる間は直接止める。
  // 止めるのは指の移動だけ（タップは止めないので、吹き出しのボタンなどはそのまま押せる）
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || mode === 'view') return;
    const stop = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
    };
    svg.addEventListener('touchmove', stop, { passive: false });
    return () => svg.removeEventListener('touchmove', stop);
  }, [mode]);

  // 盤面は指やマウスで引っぱっても動かさない（横送りは下のスクロールバーと左右のボタン、PCならホイール。
  // 道や線をなぞっているときだけ、先端が端に着いてしばらく押し続けると送る）
  const onPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!e.isPrimary) return;
    stopTour();
    if (mode === 'view') return;
    const at = toSvg(e);
    if (!at) return;
    const { node, slot } = pressTarget(race.config, slots, at);
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    reset();

    if (mode === 'route') {
      // 道の先端（矢印）か、道の途中の点から描く（途中なら、そこまで戻して続ける）
      const route = props.route ?? [];
      const from = node ? truncateRoute(route, node) : null;
      if (from) {
        drawing.current = from;
        pointer.current = { clientX: e.clientX, clientY: e.clientY };
        if (from.length !== route.length) onRoute(from);
        startEdge();
      }
      return;
    }

    gesture.current = { start: at, node, slot };
  };

  const onPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (drawing.current) {
      pointer.current = { clientX: e.clientX, clientY: e.clientY };
      extendTo(pointer.current);
      return;
    }
    if (stroke.current) {
      pointer.current = { clientX: e.clientX, clientY: e.clientY };
      extendStroke(pointer.current);
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const at = toSvg(e);
    if (!at) return;
    if (Math.hypot(at.x - g.start.x, at.y - g.start.y) < MOVE_TOL) return;
    setSelected(null);
    gesture.current = null;
    if (!g.node || !props.onStroke) return;
    // 点からなぞり始めたら一筆書き：手持ちの線があるかぎり、線のない所に次々つなぐ
    stroke.current = { base: props.build ?? EMPTY_BUILD, path: [g.node] };
    pointer.current = { clientX: e.clientX, clientY: e.clientY };
    startEdge();
    extendStroke(pointer.current);
  };

  const onPointerUp = () => {
    if (drawing.current) {
      reset();
      return;
    }
    const st = stroke.current;
    if (st) {
      reset();
      props.onStrokeEnd?.(st.base);
      return;
    }
    const g = gesture.current;
    reset();
    if (g) {
      // 点の近くなら点（トラップ）、そうでなければ線を選ぶ。同じものをもう一度押したら閉じる
      const nearNode =
        g.node && Math.hypot(g.start.x - toPx(g.node.x), g.start.y - toPx(g.node.y)) <= NODE_TAP_R ? g.node : null;
      const next: Selection | null = nearNode
        ? { kind: 'node', at: nearNode }
        : g.slot
          ? { kind: 'slot', slot: g.slot }
          : null;
      setSelected((cur) => (next && cur && sameSelection(cur, next) ? null : next));
    }
  };

  const interactive = mode === 'build';
  // 図解（demo）では操作の代わりに demo の内容を表示する
  const demoSelected: Selection | null = props.demo?.selected
    ? { kind: 'slot', slot: props.demo.selected }
    : props.demo?.selectedNode
      ? { kind: 'node', at: props.demo.selectedNode }
      : null;
  const shownSelected = props.demo ? demoSelected : interactive ? selected : null;
  const shownSlot = shownSelected?.kind === 'slot' ? shownSelected.slot : null;
  const shownDrag = drag ?? props.demo?.drag ?? null;
  const draft = props.build ?? { adds: [] };
  const bubble: { actions: RaceBubbleAction[]; side: BubbleSide; x: number; y: number } | null =
    !shownSelected || !me
      ? null
      : shownSelected.kind === 'slot'
        ? {
            actions: raceBubbleActions(race, me, draft, shownSelected.slot),
            side: bubbleSide(race, shownSelected.slot),
            x: (toPx(shownSelected.slot.a.x) + toPx(shownSelected.slot.b.x)) / 2,
            y: (toPx(shownSelected.slot.a.y) + toPx(shownSelected.slot.b.y)) / 2,
          }
        : {
            actions: trapBubbleActions(race, me, draft, shownSelected.at),
            side: shownSelected.at.y === 0 ? 'down' : 'up',
            x: toPx(shownSelected.at.x),
            y: toPx(shownSelected.at.y),
          };

  // 見えるトラップ：自分のもの（下書きを反映）と、踏まれて見つかったもの
  const myTrap = me ? draftTrap(race, me, build) : null;
  const shownTraps = [
    ...knownTraps({ traps: props.traps ?? race.traps }, me).filter((t) => t.owner !== me),
    ...(me && myTrap
      ? [{
          owner: me,
          at: myTrap,
          revealed: (props.traps ?? race.traps).some((t) => t.owner === me && t.revealed && samePoint(t.at, myTrap)),
          draft: build?.trap !== undefined,
        }]
      : []),
  ];

  const bubbleRef = useRef<HTMLDivElement>(null);
  const bubbleKey = bubble ? `${bubble.x},${bubble.y},${bubble.side},${bubble.actions.map((a) => a.label).join('/')}` : null;
  const [fit, setFit] = useState<{ key: string; side: BubbleSide; shift: number } | null>(null);
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    const box = el?.offsetParent as HTMLElement | null | undefined;
    const view = scrollRef.current;
    if (!bubble || !bubbleKey || !el || !box || !view) return;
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

  const stacks = new Map<string, RacePacketView[]>();
  for (const p of packets) {
    const k = nodeKey(p.position);
    stacks.set(k, [...(stacks.get(k) ?? []), p]);
  }

  // 区間（スタート → 第1地点 → 第2地点 → … → ゴール）の帯。境目は、その番号の地点がある列（全員で最も右）
  const longest = Math.max(...race.players.map((id) => checkpointsOf(race, id).length));
  const bounds = [
    0,
    ...Array.from({ length: longest }, (_, i) => Math.max(...race.players.map((id) => checkpointsOf(race, id)[i]?.x ?? 0))),
  ];
  const sections = bounds.slice(1).map((x2, i) => ({ x1: bounds[i]!, x2 }));

  const myRoute = props.route && props.route.length > 0 ? props.route : null;
  const others = props.routes ?? null;

  return (
    <div className={`board-view race-view ${more.left ? 'more-left' : ''} ${more.right ? 'more-right' : ''}`}>
      {(['left', 'right'] as const).map((side) =>
        more[side] ? (
          <button
            key={side}
            type="button"
            className={`board-more ${side}`}
            aria-label={side === 'left' ? '盤面の左を見る' : '盤面の右を見る'}
            onClick={() => {
              const el = scrollRef.current;
              if (el) el.scrollBy({ left: (side === 'left' ? -0.5 : 0.5) * el.clientWidth, behavior: 'smooth' });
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
            className={`board race-board mode-${mode} ${drag ? 'dragging' : ''} ${props.className ?? ''}`}
            viewBox={`0 0 ${width} ${height}`}
            style={{ aspectRatio: `${width} / ${height}` }}
            role="img"
            aria-label="レースのコース"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={reset}
            onContextMenu={(e) => e.preventDefault()}
          >
            <defs>
              <filter id="glow" filterUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
                <feGaussianBlur stdDeviation="5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
              <filter id="glow-box" x="-50%" y="-50%" width="200%" height="200%">
                <feGaussianBlur stdDeviation="5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* 区間の帯と名前 */}
            {sections.length > 1 &&
              sections.map((s, i) => (
                <g key={i} pointerEvents="none">
                  <rect
                    className={`section-band stage-${i % 3}`}
                    x={i === 0 ? 0 : toPx(s.x1)}
                    y={0}
                    width={(i === sections.length - 1 ? width : toPx(s.x2)) - (i === 0 ? 0 : toPx(s.x1))}
                    height={height}
                  />
                  <text className={`section-name stage-${i % 3}`} x={(toPx(s.x1) + toPx(s.x2)) / 2} y={22}>
                    {SECTION_NAMES[i] ?? `${i + 1}th`} STAGE
                  </text>
                </g>
              ))}

            {/* 線を張れる場所（空き） */}
            <g stroke="#1f2a48" strokeWidth={3} strokeDasharray="4 8">
              {slots.map((s) => (
                <line key={edgeKey(s.a, s.b)} x1={toPx(s.a.x)} y1={toPx(s.a.y)} x2={toPx(s.b.x)} y2={toPx(s.b.y)} />
              ))}
            </g>

            {/* 安全地帯：中継局・宛先（誰のものでも）の点だけを区切る枠。ウイルスは入れず、検問も置けない */}
            <g pointerEvents="none" aria-hidden="true">
              {[...new Map(race.players.flatMap((id) => checkpointsOf(race, id)).map((c) => [nodeKey(c), c])).values()].map((c) => (
                <g key={nodeKey(c)} className="safe-zone" transform={`translate(${toPx(c.x)} ${toPx(c.y)})`}>
                  <rect className="safe-zone-tile" x={-SAFE_R} y={-SAFE_R} width={SAFE_R * 2} height={SAFE_R * 2} rx={14} />
                  <rect className="safe-zone-inner" x={-SAFE_R + 6} y={-SAFE_R + 6} width={(SAFE_R - 6) * 2} height={(SAFE_R - 6) * 2} rx={9} />
                  <g transform={`translate(${-SAFE_R + 2} ${-SAFE_R + 2})`}>
                    <path className="safe-zone-shield" d="M0 -9 L8 -6 L8 0 C8 5 4 8 0 10 C-4 8 -8 5 -8 0 L-8 -6 Z" />
                    <path className="safe-zone-check" d="M-3.5 0.5 L-1 3 L4 -2.5" />
                  </g>
                </g>
              ))}
            </g>

            {/* 線 */}
            <g strokeLinecap="round">
              {race.edges.map((e) => {
                const key = edgeKey(e.a, e.b);
                const owner = raceOwner(e);
                const viral = owner === VIRUS_LAYER;
                const color = viral ? VIRUS_LINE_COLOR : owner ? playerStyle(owner).color : INITIAL_EDGE_COLOR;
                const layers = e.layers.length;
                const xy = { x1: toPx(e.a.x), y1: toPx(e.a.y), x2: toPx(e.b.x), y2: toPx(e.b.y) };
                // 構築中は盤面の線を少し暗くして、自分の下書きを目立たせる
                const dim = !!build;
                return (
                  <g key={key}>
                    {layers > 1 && (
                      <line {...xy} stroke={color} strokeWidth={9 + 8 * (layers - 1)} opacity={dim ? 0.15 : 0.3} />
                    )}
                    <line
                      {...xy}
                      className={viral ? 'edge-virus' : undefined}
                      stroke={color}
                      strokeWidth={viral ? 7 : owner ? 9 : 7}
                      strokeLinecap={viral ? 'butt' : undefined}
                      opacity={dim ? 0.5 : 1}
                      strokeDasharray={viral ? VIRUS_LINE_DASH : undefined}
                      filter={owner && !viral ? 'url(#glow)' : undefined}
                    />
                  </g>
                );
              })}
              {/* VPN の線：持ち主だけが通れる。持ち主の色の太い管に、光が流れる（全員に見える） */}
              {race.edges.filter((e) => e.vpn !== undefined).map((e) => (
                <VpnLine key={`vpn-${edgeKey(e.a, e.b)}`} a={e.a} b={e.b} color={playerStyle(e.vpn!).color} />
              ))}
              {draftVpn.map(([a, b]) => (
                <VpnLine key={`vpn-draft-${edgeKey(a, b)}`} a={a} b={b} color={myColor} draft />
              ))}
              {draftAdds.map(([a, b]) => (
                <line
                  key={edgeKey(a, b)}
                  className="edge-draft"
                  x1={toPx(a.x)} y1={toPx(a.y)} x2={toPx(b.x)} y2={toPx(b.y)}
                  stroke={myColor}
                  strokeWidth={9}
                  filter="url(#glow)"
                />
              ))}
            </g>

            {/* 線の持ち主の記号と重なりの数 */}
            <g>
              {race.edges
                .filter(
                  (e) =>
                    (raceOwner(e) !== null || e.layers.length > 1) && raceOwner(e) !== VIRUS_LAYER,
                )
                .map((e) => {
                  const cx = (toPx(e.a.x) + toPx(e.b.x)) / 2;
                  const cy = (toPx(e.a.y) + toPx(e.b.y)) / 2;
                  const owner = raceOwner(e);
                  const color = owner ? playerStyle(owner).color : INITIAL_EDGE_COLOR;
                  const dim = !!build;
                  return (
                    <g key={edgeKey(e.a, e.b)} transform={`translate(${cx} ${cy})`} opacity={dim ? 0.55 : 1}>
                      <circle r={11} fill="#0b0f1a" stroke={color} strokeWidth={2} />
                      <text className="edge-symbol" fill={color}>{owner ? playerStyle(owner).symbol : ''}</text>
                      {e.layers.length > 1 && <LayerCount count={e.layers.length} color={color} />}
                    </g>
                  );
                })}
            </g>

            {shownSlot && (
              <line
                className="edge-selected"
                x1={toPx(shownSlot.a.x)} y1={toPx(shownSlot.a.y)}
                x2={toPx(shownSlot.b.x)} y2={toPx(shownSlot.b.y)}
                pointerEvents="none"
              />
            )}

            {/* 下書きの印：つなぐ ＋ */}
            {draftAdds.map((p) => (
              <DraftMark
                key={edgeKey(p[0], p[1])}
                pair={p}
                color={myColor}
                text="+"
              />
            ))}

            {/* 危ない範囲：目覚めているウイルスから回線で数歩以内 */}
            {props.danger && props.danger.size > 0 && (
              <g pointerEvents="none" className="virus-danger">
                {[...props.danger].map(([key, d]) => {
                  const [x, y] = key.split(',').map(Number) as [number, number];
                  return <circle key={key} cx={toPx(x)} cy={toPx(y)} r={30 - d * 4} opacity={0.32 - d * 0.07} />;
                })}
              </g>
            )}

            {/* ノード */}
            <g fill="#cbd5e1">
              {Array.from({ length: race.config.height }, (_, y) =>
                Array.from({ length: race.config.width }, (_, x) => (
                  <circle key={`${x},${y}`} cx={toPx(x)} cy={toPx(y)} r={NODE_R} />
                )),
              )}
            </g>

            {shownSelected?.kind === 'node' && (
              <circle
                className="node-selected"
                cx={toPx(shownSelected.at.x)} cy={toPx(shownSelected.at.y)} r={24}
                pointerEvents="none"
              />
            )}

            {props.hint && (
              <circle className="coach-hint" cx={toPx(props.hint.x)} cy={toPx(props.hint.y)} r={22} pointerEvents="none" />
            )}

            {/* トラップ */}
            <g pointerEvents="none">
              {shownTraps.map((t) => (
                <TrapMark key={t.owner} at={t.at} color={playerStyle(t.owner).color} draft={'draft' in t && t.draft} revealed={t.revealed} />
              ))}
            </g>

            {/* ウイルス */}
            <g pointerEvents="none">
              {(props.viruses ?? race.viruses).map((v) => (
                <VirusMark key={v.id} virus={v} />
              ))}
            </g>

            {/* スタート・経由地点・ゴール：自分の分は大きく、ほかの人の分はその人の色で小さく薄く */}
            <g>
              {[...race.players].sort((x, y) => (x === me ? 1 : y === me ? -1 : 0)).map((id) => {
                const packet = race.packets.find((p) => p.player === id);
                const course = checkpointsOf(race, id);
                const st = playerStyle(id);
                const mine = id === me;
                // スタート：どこから出たか（再送で戻る場所）が分かるよう、地点と同じ形で出す
                const start = race.starts[id];
                const sr = mine ? 32 : 22;
                const startMark = start && (
                  <g
                    key={`${id}-start`}
                    transform={`translate(${toPx(start.x)} ${toPx(start.y)})`}
                    className={`checkpoint start ${mine ? 'mine' : 'other'}`}
                    style={{ ['--cp' as string]: st.color }}
                    pointerEvents="none"
                  >
                    <rect x={-sr} y={-sr} width={sr * 2} height={sr * 2} rx={10} className="checkpoint-box" />
                    <text className="checkpoint-text">{mine ? 'START' : 'S'}</text>
                    {!mine && <text className="checkpoint-owner" x={sr - 2} y={-sr + 2}>{st.symbol}</text>}
                  </g>
                );
                return [startMark, ...course.map((c, i) => {
                  const passed = !!packet && packet.next > i;
                  const goal = i === course.length - 1;
                  const r = mine ? 32 : 22;
                  return (
                    <g
                      key={`${id}-${i}`}
                      transform={`translate(${toPx(c.x)} ${toPx(c.y)})`}
                      className={`checkpoint ${mine ? 'mine' : 'other'} ${goal ? 'goal' : ''} ${passed ? 'passed' : ''} ${mine && packet?.next === i ? 'next' : ''}`}
                      style={{ ['--cp' as string]: st.color }}
                      pointerEvents="none"
                    >
                      <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={goal ? r : 10} className="checkpoint-box" />
                      <text className="checkpoint-text">{passed ? '✓' : goal ? (mine ? 'GOAL' : 'G') : i + 1}</text>
                      {!mine && <text className="checkpoint-owner" x={r - 2} y={-r + 2}>{st.symbol}</text>}
                      {mine && goal && touring && (
                        <g className="goal-callout">
                          <rect className="goal-ring" x={-42} y={-42} width={84} height={84} rx={42} fill="none" stroke={st.color} strokeWidth={4} />
                          <g transform={`translate(${c.x >= race.config.width / 2 ? -104 : 104} 0)`}>
                            <rect x={-54} y={-20} width={108} height={40} rx={20} fill={st.color} />
                            <text className="goal-text">ゴール</text>
                          </g>
                        </g>
                      )}
                    </g>
                  );
                })];
              })}
            </g>

            {/* 構築・ルート決定中：相手が前のターンに通った道（次の動きを読む手がかり） */}
            {!others && (race.phase === 'build' || race.phase === 'route') && (
              <g className="last-paths" fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
                {Object.entries(race.lastRoutes ?? {}).map(([player, points]) => {
                  if (points.length < 2 || player === me) return null;
                  const shift = ROUTE_SHIFT[PLAYER_STYLES.findIndex((p) => p.id === player)] ?? 0;
                  const end = points.at(-1)!;
                  return (
                    <g key={player} className="last-path" stroke={playerStyle(player).color}>
                      <polyline
                        points={points.map((p) => `${toPx(p.x) + shift},${toPx(p.y) + shift}`).join(' ')}
                        strokeWidth={4}
                        strokeDasharray="3 8"
                      />
                      <circle cx={toPx(end.x) + shift} cy={toPx(end.y) + shift} r={6} strokeWidth={2} />
                    </g>
                  );
                })}
              </g>
            )}

            {/* 実行中：全員の道 */}
            {others && (
              <g fill="none" strokeLinecap="round" strokeLinejoin="round" pointerEvents="none">
                {[...others.entries()].map(([player, points]) => {
                  if (points.length < 2 || player === me) return null;
                  const shift = ROUTE_SHIFT[PLAYER_STYLES.findIndex((p) => p.id === player)] ?? 0;
                  return (
                    <polyline
                      key={player}
                      points={points.map((p) => `${toPx(p.x) + shift},${toPx(p.y) + shift}`).join(' ')}
                      stroke={playerStyle(player).color}
                      strokeWidth={4}
                      strokeDasharray="10 8"
                      opacity={0.75}
                      className="preview-path"
                    />
                  );
                })}
              </g>
            )}

            {/* 自分の道と、続きを描ける先端の矢印 */}
            {myRoute && me && (
              <RoutePath points={myRoute} color={myColor} editing={mode === 'route'} />
            )}

            {/* 疾走の残像：直前の点から今の点まで、進んだ向きに伸びて消える光の帯（実行中、1歩進むたび） */}
            <g pointerEvents="none">
              {/* VPN の特急：太い光の帯が長く残り、流れ星のように尾を引く */}
              {[...dashes].filter(([player]) => props.express?.includes(player)).map(([player, d]) => (
                <ExpressTrail key={`express-${player}-${d.seq}`} dash={d} color={playerStyle(player).color} />
              ))}
              {[...dashes].map(([player, d]) => (
                // 外側はプレイヤーの色の光、内側は白い芯（同じ色の道の上でも見えるように）
                <g key={`${player}-${d.seq}`}>
                  {(['glow', 'core'] as const).map((part) => (
                    <line
                      key={part}
                      className={`dash-trail ${part}`}
                      x1={toPx(d.from.x)}
                      y1={toPx(d.from.y)}
                      x2={toPx(d.to.x)}
                      y2={toPx(d.to.y)}
                      pathLength={1}
                      stroke={part === 'glow' ? playerStyle(player).color : '#ffffff'}
                    />
                  ))}
                </g>
              ))}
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
                    className={`packet race-packet${props.express?.includes(p.player) ? ' express' : ''}`}
                    style={{ transform: `translate(${toPx(p.position.x) + dx}px, ${toPx(p.position.y) + dy}px)` }}
                  >
                    {dashes.get(p.player) && !p.trapped && <SpeedLines key={dashes.get(p.player)!.seq} dash={dashes.get(p.player)!} express={!!props.express?.includes(p.player)} />}
                    {p.player === me && !p.finished && (
                      <circle className="active-ring" r={30} fill="none" stroke={st.color} strokeWidth={3} />
                    )}
                    <PacketSprite tapeColor={st.color} pixel={3.5} />
                    {p.finished && <Badge text="✓" color="#4ade80" />}
                    {p.trapped && !p.finished && <Badge text="!" color="#f87171" />}
                    {props.infected?.includes(p.player) && !p.finished && <Badge text="✕" color="#c026d3" />}
                    {!p.finished && props.shields?.includes(p.player) && <ShieldBadge />}
                    {!p.finished && !props.shields?.includes(p.player) && props.shielded?.includes(p.player) && <ShieldBadge used />}
                    {!p.finished && props.signatures?.includes(p.player) && <SignatureBadge />}
                    {!p.finished && props.vpns?.includes(p.player) && <VpnBadge />}
                    {!p.finished && !props.signatures?.includes(p.player) && props.signed?.includes(p.player) && <SignatureBadge used />}
                    {props.cpu?.includes(p.player) && <CpuBadge offline={!!props.offline?.includes(p.player)} />}
                    {props.moods?.get(p.player) && <MoodBubble mood={props.moods.get(p.player)!} below={p.position.y === 0} />}
                  </g>
                );
              })}
            </g>

            {props.pings && props.pings.length > 0 && (
              <g className="board-pings" pointerEvents="none">
                {props.pings.map((p) => (
                  <circle key={p.id} className={`board-ping ev-${p.kind} ${p.mine ? 'mine' : ''}`} cx={toPx(p.at.x)} cy={toPx(p.at.y)} r={p.mine ? 58 : 44} />
                ))}
              </g>
            )}

            {shownDrag && <DragLine drag={shownDrag} color={myColor} />}
          </svg>
          {props.packetNote && myPacket && (
            <div
              key={props.packetNote.id}
              className={`packet-note ${myPacket.position.y === 0 ? 'below' : 'above'} ${
                myPacket.position.x === 0 ? 'from-left' : myPacket.position.x === race.config.width - 1 ? 'from-right' : ''
              }`}
              style={{
                left: `${(toPx(myPacket.position.x) / width) * 100}%`,
                top: `${(toPx(myPacket.position.y) / height) * 100}%`,
                ['--note-ms' as string]: `${props.packetNote.ms}ms`,
                ['--note-color' as string]: myColor,
              }}
              role="status"
            >
              {props.packetNote.text}
            </div>
          )}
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
                  disabled={a.disabled}
                  tabIndex={interactive ? undefined : -1}
                  onClick={() => {
                    if (!interactive || a.disabled) return;
                    setSelected(null);
                    if (shownSelected.kind === 'node') onTrap(shownSelected.at);
                    else if (a.kind === 'draw') onDraw(shownSelected.slot);
                    else if (a.kind === 'cancelAdds') onCancelAdds();
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {more.size < 1 && <BoardScrollbar view={scrollRef} start={more.start} size={more.size} onUse={stopTour} />}
    </div>
  );
});

const sameSelection = (x: Selection, y: Selection): boolean =>
  x.kind === 'slot' ? y.kind === 'slot' && sameSlot(x.slot, y.slot) : y.kind === 'node' && samePoint(x.at, y.at);

/**
 * 盤面の下のスクロールバー。盤面そのものは引っぱっても動かないので、横送りはここで行う。
 * つまみを引くか、溝を押す（押した所へ飛んで、そのまま引ける）。ホイールでも動く。
 */
function BoardScrollbar(props: {
  view: { readonly current: HTMLDivElement | null };
  start: number;
  size: number;
  onUse: () => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  /** 溝の上の位置（0〜1）につまみの grab の位置が来るように送る */
  const moveTo = (clientX: number) => {
    const el = props.view.current;
    const box = track.current?.getBoundingClientRect();
    if (!el || !box || grab.current === null || box.width === 0) return;
    const ratio = (clientX - box.left) / box.width - grab.current;
    el.scrollLeft = ratio * el.scrollWidth;
  };
  return (
    <div
      ref={track}
      className="board-scrollbar"
      role="scrollbar"
      aria-orientation="horizontal"
      aria-label="盤面の横スクロール"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round((props.start / Math.max(1e-6, 1 - props.size)) * 100)}
      onPointerDown={(e) => {
        if (!e.isPrimary) return;
        props.onUse();
        const box = e.currentTarget.getBoundingClientRect();
        const at = (e.clientX - box.left) / box.width;
        // つまみの上ならつかんだ位置を保ち、溝ならつまみの真ん中を合わせる
        grab.current = at >= props.start && at <= props.start + props.size ? at - props.start : props.size / 2;
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
        moveTo(e.clientX);
      }}
      onPointerMove={(e) => moveTo(e.clientX)}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
      onWheel={(e) => {
        const el = props.view.current;
        if (el) el.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      }}
    >
      <div className="board-scrollbar-thumb" style={{ left: `${props.start * 100}%`, width: `${props.size * 100}%` }} />
    </div>
  );
}

/** トラップの印：持ち主の色のとげのある円。下書きは点線、ほかの人に見つかったものは光らせる */
/** ウイルスのドット絵（7×6）。1 が体、2 が目 */
const VIRUS_PIXELS = [
  '0101010',
  '0011100',
  '1112111',
  '0111110',
  '1011101',
  '0100010',
];
const VIRUS_COLORS: Record<RaceVirus['state'], string> = { active: '#f43f5e', resting: '#a78bfa' };

/** ウイルス。動いている（赤く震える）／休み（薄い紫） */
function VirusMark({ virus }: { virus: RaceVirus }) {
  const px = 5;
  const color = VIRUS_COLORS[virus.state];
  return (
    <g
      className={`virus ${virus.state}`}
      style={{ transform: `translate(${toPx(virus.at.x)}px, ${toPx(virus.at.y)}px)` }}
      aria-label={virus.state === 'active' ? 'ウイルス' : '休んでいるウイルス'}
    >
      <circle r={22} fill="#0b0f1a" stroke={color} strokeWidth={2} />
      <g className="virus-body" transform={`translate(${-3.5 * px} ${-3 * px})`}>
        {VIRUS_PIXELS.flatMap((row, y) =>
          [...row].map((c, x) =>
            c === '0' ? null : (
              <rect key={`${x},${y}`} x={x * px} y={y * px} width={px} height={px} fill={c === '2' ? '#0b0f1a' : color} />
            ),
          ),
        )}
      </g>
    </g>
  );
}

function TrapMark({ at, color, draft, revealed }: { at: Point; color: string; draft: boolean; revealed: boolean }) {
  const spikes = Array.from({ length: 16 }, (_, i) => {
    const r = i % 2 === 0 ? 24 : 15;
    const a = (i / 16) * Math.PI * 2;
    return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');
  return (
    <g transform={`translate(${toPx(at.x)} ${toPx(at.y)})`} className={`trap ${draft ? 'draft' : ''} ${revealed ? 'revealed' : ''}`}>
      <polygon
        points={spikes}
        fill="#0b0f1a"
        stroke={color}
        strokeWidth={3}
        strokeLinejoin="round"
        strokeDasharray={draft ? '5 4' : undefined}
        filter={revealed ? 'url(#glow-box)' : undefined}
      />
      <text className="trap-text" fill={color}>!</text>
    </g>
  );
}

/**
 * 自分の道。先端に矢印を出し、描いている間（editing）は矢印を光らせて「ここから続けて描ける」と知らせる。
 * まだ1歩も描いていなければ、パケットの周りに「ここからなぞる」の輪を出す。
 */
export function RoutePath({ points, color, editing }: { points: readonly Point[]; color: string; editing: boolean }) {
  const last = points.at(-1)!;
  if (points.length < 2) {
    return editing ? (
      <g transform={`translate(${toPx(last.x)} ${toPx(last.y)})`} pointerEvents="none">
        <circle className="route-start" r={40} fill="none" stroke={color} strokeWidth={4} strokeDasharray="8 6" />
      </g>
    ) : null;
  }
  const prev = points.at(-2)!;
  const angle = Math.atan2(last.y - prev.y, last.x - prev.x) * (180 / Math.PI);
  return (
    <g pointerEvents="none" className={`route ${editing ? 'editing' : ''}`}>
      <polyline
        points={points.map((p) => `${toPx(p.x)},${toPx(p.y)}`).join(' ')}
        fill="none"
        stroke="#0b0f1a"
        strokeWidth={16}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.7}
      />
      <polyline
        points={points.map((p) => `${toPx(p.x)},${toPx(p.y)}`).join(' ')}
        fill="none"
        stroke={color}
        strokeWidth={7}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="route-line"
      />
      <g transform={`translate(${toPx(last.x)} ${toPx(last.y)}) rotate(${angle})`}>
        {editing && <circle className="route-head-ring" r={34} fill="none" stroke={color} strokeWidth={3} />}
        <path d="M 26 0 L -6 -20 L 0 0 L -6 20 Z" fill={color} stroke="#0b0f1a" strokeWidth={4} strokeLinejoin="round" filter="url(#glow-box)" />
      </g>
    </g>
  );
}

/** 1歩ぶんの移動（疾走の演出に使う）。seq は歩くたびに増え、演出を最初から再生し直すための key にする */
interface Dash {
  readonly from: Point;
  readonly to: Point;
  readonly seq: number;
}

/**
 * パケットが隣の点へ1歩進んだら、その向きを覚えておく（実行フェーズで疾走の演出を出すため）。
 * 隣でない動き（ウイルスで中継局へ戻る・ターンの切り替わり）は演出しない
 */
function useDashes(packets: readonly RacePacketView[]): ReadonlyMap<PlayerId, Dash> {
  const prev = useRef(new Map<PlayerId, Point>());
  const [dashes, setDashes] = useState<ReadonlyMap<PlayerId, Dash>>(new Map());
  useLayoutEffect(() => {
    const moved: [PlayerId, Point, Point][] = [];
    for (const p of packets) {
      const before = prev.current.get(p.player);
      if (before && Math.abs(before.x - p.position.x) + Math.abs(before.y - p.position.y) === 1) {
        moved.push([p.player, before, p.position]);
      }
      prev.current.set(p.player, p.position);
    }
    if (moved.length === 0) return;
    setDashes((cur) => {
      const next = new Map(cur);
      for (const [player, from, to] of moved) next.set(player, { from, to, seq: (cur.get(player)?.seq ?? 0) + 1 });
      return next;
    });
  }, [packets]);
  return dashes;
}

export type Mood = 'happy' | 'grumpy';

/** もやもや（からまった線）。決まった形にするため、読み込み時に1回だけ作る */
const SCRIBBLE = (() => {
  const pts: string[] = [];
  // 丸い輪をずらしながら何周も重ねて、毛糸玉のようにからませる
  for (let i = 0; i <= 140; i++) {
    const t = (i / 140) * Math.PI * 2 * 3.3;
    const x = 9 * Math.cos(t) + 4.6 * Math.cos(t * 0.37 + 1);
    const y = 8.5 * Math.sin(t) + 4.6 * Math.sin(t * 0.29 + 2);
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M${pts.join('L')}`;
})();

/**
 * コマの右上（いちばん上の列では右下）に出す、気分の吹き出し。
 * happy：ご機嫌な「♪」（はずむ）。grumpy：不機嫌なもやもや（ぷるぷる震えて、湯気が上がる）
 */
function MoodBubble({ mood, below }: { mood: Mood; below: boolean }) {
  const cy = below ? 36 : -36;
  return (
    <g className={`mood mood-${mood}`} transform={`translate(30, ${cy})`} pointerEvents="none" aria-hidden="true">
      <g className="mood-pop">
        {/* しっぽ（コマの方へ向ける） */}
        <path className="mood-bubble" d={below ? 'M-15,-10 L-26,-25 L-4,-15 Z' : 'M-15,10 L-26,25 L-4,15 Z'} />
        <circle className="mood-bubble" r={22} />
        {mood === 'happy' ? (
          // 八分音符（文字の「♪」は端末によって絵文字になるので、形で描く）
          <g className="mood-note">
            <ellipse cx={-4} cy={8} rx={6.2} ry={4.6} transform="rotate(-22 -4 8)" />
            <rect x={0.6} y={-12} width={2.8} height={20} rx={1.2} />
            <path d="M2,-13 C6,-10 11,-7 10,1 C9,-3 6,-5 2,-6 Z" />
          </g>
        ) : (
          <>
            <path className="mood-scribble" d={SCRIBBLE} />
            <g className="mood-puffs">
              <circle cx={16} cy={-21} r={3.2} />
              <circle cx={22} cy={-28} r={2.2} />
            </g>
          </>
        )}
      </g>
    </g>
  );
}

/** 進む向きの後ろへ流れる風の線（パケットの絵の後ろに重ねる）。特急（VPN）のときは本数を増やして長く伸ばす */
function SpeedLines({ dash, express = false }: { dash: Dash; express?: boolean }) {
  const angle = (Math.atan2(dash.to.y - dash.from.y, dash.to.x - dash.from.x) * 180) / Math.PI;
  return (
    <g transform={`rotate(${angle})`} pointerEvents="none">
      {express ? (
        <g className="speed-lines express">
          <line x1={-24} y1={-16} x2={-70} y2={-16} />
          <line x1={-28} y1={-7} x2={-96} y2={-7} />
          <line x1={-30} y1={2} x2={-120} y2={2} />
          <line x1={-28} y1={10} x2={-90} y2={10} />
          <line x1={-24} y1={18} x2={-64} y2={18} />
        </g>
      ) : (
        <g className="speed-lines">
          <line x1={-26} y1={-11} x2={-48} y2={-11} />
          <line x1={-30} y1={0} x2={-60} y2={0} />
          <line x1={-26} y1={11} x2={-44} y2={11} />
        </g>
      )}
    </g>
  );
}

/** VPN の線：金色の太い管の中に持ち主の色の線と、流れる白い光（下書きは管を点線に） */
function VpnLine({ a, b, color, draft = false }: { a: Point; b: Point; color: string; draft?: boolean }) {
  const xy = { x1: toPx(a.x), y1: toPx(a.y), x2: toPx(b.x), y2: toPx(b.y) };
  return (
    <g className={`vpn-line${draft ? ' draft' : ''}`} pointerEvents="none">
      <line {...xy} className="vpn-shell" filter="url(#glow)" />
      <line {...xy} className="vpn-tube" stroke={color} />
      <line {...xy} className="vpn-flow" />
    </g>
  );
}

/** 特急（VPN）の残像：1歩ぶんの太い光の帯が、進む向きへ流れて長く尾を引く */
function ExpressTrail({ dash, color }: { dash: Dash; color: string }) {
  const xy = { x1: toPx(dash.from.x), y1: toPx(dash.from.y), x2: toPx(dash.to.x), y2: toPx(dash.to.y) };
  return (
    <g className="express-trail">
      <line {...xy} className="express-glow" stroke={color} pathLength={1} />
      <line {...xy} className="express-core" pathLength={1} />
    </g>
  );
}
