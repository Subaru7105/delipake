import {
  createRace,
  edgeKey,
  edgesWithBuild,
  RACE_DEFAULTS,
  virusReach,
  VIRUS_LAYER,
  samePoint,
  stockAfter,
  type EdgePair,
  type PlayerId,
  type Point,
  type RaceBuild,
  type RaceState,
  type RaceVirus,
} from '@delipake/core';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { boardSize, toPx, type Slot } from '../geometry';
import { RaceBoard, type RaceBoardMode, type RacePacketView } from '../race/RaceBoard';
import { feelReachGoal } from '../feel/feel';
import { useBuildFeel, useRouteFeel } from '../feel/useFeel';
import { checkpointsOnRoute } from '../race/draft';
import { useBuildDraft } from '../race/useBuildDraft';
import { BUILD_MS, ROUTE_MS } from '../race/useRaceGame';
import type { Drag } from './board/hitTest';
import { CONFIRM_DELAY_MS } from './game/ConfirmButton';

/**
 * 遊び方のカード。実際の盤面（RaceBoard）を小さく表示し、指の動きと結果を自動でループ再生する。
 * GIF ではなく本物の部品で描くので、UI を変えても説明が自動で追従する。
 */

const W = 5;
/** 図解は3行の小さな盤面で十分に伝わるので、本番（6行）より小さくする */
const H = 3;
const P = (x: number, y: number): Point => ({ x, y });
const at = (player: PlayerId, p: Point, finished = false): RacePacketView => ({ player, position: p, finished });

/** 図解の1場面 */
interface Scene {
  readonly ms: number;
  readonly race: RaceState;
  readonly packets: readonly RacePacketView[];
  readonly mode?: RaceBoardMode;
  readonly build?: RaceBuild | null;
  readonly route?: readonly Point[] | null;
  readonly routes?: ReadonlyMap<PlayerId, readonly Point[]> | null;
  /** 指の位置（マス単位の座標）。down は押している */
  readonly finger?: { readonly x: number; readonly y: number; readonly down: boolean } | null;
  readonly drag?: Drag | null;
  readonly selected?: Slot | null;
  /** 選んだ点（トラップの吹き出し） */
  readonly selectedNode?: Point | null;
  /** ウイルスにぶつかった人（バッジを出す） */
  readonly infected?: readonly PlayerId[];
  /** 盾を持っている人（盾のマークを出す） */
  readonly shields?: readonly PlayerId[];
  /** 盾でウイルスを防いだ人（盾のマークが弾けて消える） */
  readonly shielded?: readonly PlayerId[];
  /** 電子署名を持っている人（ペン先のマークを出す） */
  readonly signatures?: readonly PlayerId[];
  /** 電子署名で検問を素通りした人（ペン先のマークが弾けて消える） */
  readonly signed?: readonly PlayerId[];
  /** VPN をまだ使っていない人（鍵のマークを出す） */
  readonly vpns?: readonly PlayerId[];
  /** VPN の線を特急で進んでいる人 */
  readonly express?: readonly PlayerId[];
  /** 危ない範囲を出す */
  readonly danger?: boolean;
  /** 盤面の下に出す短い説明 */
  readonly note?: string;
  /** ここから盤面を作り直す（パケットが逆戻りするアニメーションを出さない） */
  readonly reset?: boolean;
}

/** 「やってみる」：本物の盤面を操作して、課題ができたら合格 */
interface Practice {
  readonly mode: 'build' | 'route';
  readonly task: string;
  readonly success: string;
  readonly race: () => RaceState;
  readonly done: (race: RaceState, build: RaceBuild, route: readonly Point[]) => boolean;
}

interface Demo {
  readonly title: string;
  readonly text: string;
  /** チュートリアルの最初の説明（count を指定したとき）に出す、やさしい本文。省略なら text */
  readonly short?: string;
  readonly scenes: () => Scene[];
  readonly practice?: Practice;
}

/**
 * 図解用の小さなコース。P1（●）は (0,1) から地点 (2,0) → ゴール (4,1)、P2（▲）は (0,2) から (2,2) → (4,0)。
 * 線の後ろに重なり（塗った人。初期線は null）を並べると、その重なりで描く。
 */
function course(edges: readonly (readonly [Point, Point, ...(PlayerId | null)[]])[], players: 1 | 2 = 2): RaceState {
  const race = createRace({
    config: { width: W, height: H },
    players: [
      { id: 'P1', start: P(0, 1), checkpoints: [P(2, 0), P(4, 1)] },
      { id: 'P2', start: P(0, 2), checkpoints: [P(2, 2), P(4, 0)] },
    ].slice(0, players),
    initialEdges: edges.map(([a, b]) => [a, b] as const),
  });
  const layers = new Map(edges.map(([a, b, ...l]) => [edgeKey(a, b), l.length ? l : [null]]));
  return { ...race, edges: race.edges.map((e) => ({ ...e, layers: layers.get(edgeKey(e.a, e.b)) ?? e.layers })) };
}

/** 場面のパケットの位置（next は通った地点の数） */
function moved(race: RaceState, where: readonly [PlayerId, Point, number][]): RaceState {
  return { ...race, packets: where.map(([player, position, next]) => ({ player, position, next })) };
}

const build = (adds: EdgePair[]): RaceBuild => ({ adds });
const virus = (at: Point, state: RaceVirus['state']): RaceVirus => ({ id: 0, at, prev: null, state, restUntil: 0 });
const withVirus = (race: RaceState, v: RaceVirus): RaceState => ({ ...race, viruses: [v] });

/** 下書きを反映した線で、from から to まで行けるか */
function reachable(race: RaceState, b: RaceBuild, from: Point, to: Point): boolean {
  const edges = edgesWithBuild(race, 'P1', b);
  const seen = new Set([edgeKey(from, from)]);
  const queue = [from];
  while (queue.length) {
    const cur = queue.shift()!;
    if (samePoint(cur, to)) return true;
    for (const e of edges) {
      const next = samePoint(e.a, cur) ? e.b : samePoint(e.b, cur) ? e.a : null;
      if (next && !seen.has(edgeKey(next, next))) {
        seen.add(edgeKey(next, next));
        queue.push(next);
      }
    }
  }
  return false;
}
const dragAt = (x: number, y: number) => ({ x: toPx(x), y: toPx(y) });

const ALL_DEMOS: readonly Demo[] = [
  {
    title: 'あなたの使命',
    text: 'ここはネットワークの世界。あなたは「パケット便」の配達員です。大事なデータを詰めた箱（自分の色のテープ）を、依頼どおり中継局 1 → 2 を経由して、宛先サーバー（ゴール）まで届けよう。中継局と宛先は人ごとに違います。ライバル便より早く届けた人が勝ち！',
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)], [P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)]], 1);
      const path = [P(0, 1), P(1, 1), P(1, 0), P(2, 0), P(3, 0), P(3, 1), P(4, 1)];
      const step = (i: number, ms: number, note?: string): Scene => ({
        ms,
        race: moved(r, [['P1', path[i]!, i >= 6 ? 2 : i >= 3 ? 1 : 0]]),
        packets: [at('P1', path[i]!, i === 6)],
        route: path.slice(i),
        ...(note ? { note } : {}),
      });
      return [
        { ...step(0, 1400, '中継局 1 を経由して宛先へ'), reset: true },
        step(1, 450), step(2, 450), step(3, 900, '中継局 1 を通過 ✓'), step(4, 450), step(5, 450),
        step(6, 1800, '配達完了！'),
      ];
    },
  },
  {
    title: 'ターンの流れ',
    short: '毎ターン、全員が同時に「① ルート構築（線をつなぐ）→ ② ルート決定（進む道を描く）→ ③ 実行（みんな一斉に進む）」をくり返します。説明はここまで。さっそく本物の盤面で練習してみよう！',
    text: `全員が同時に「ルート構築（${BUILD_MS / 1000}秒）→ ルート決定（${ROUTE_MS / 1000}秒）→ 実行」を繰り返します。ほかの人の構築は、締め切るまで見えません。全員が「準備OK」「この道で決定」を押せば、時間を待たずに次へ進みます（「準備OK」は押してから${CONFIRM_DELAY_MS / 1000}秒で締め切ります。その間にもう一度押すとキャンセルできます）。`,
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(0, 2), P(1, 2)]]);
      const b = build([[P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)]]);
      const built = course([
        [P(0, 1), P(1, 1)], [P(0, 2), P(1, 2)],
        [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P1'], [P(1, 2), P(2, 2), 'P2'],
      ]);
      const mine = [P(0, 1), P(1, 1), P(1, 0), P(2, 0)];
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine], ['P2', theirs]]);
      const packets = (i: number) => [at('P1', mine[Math.min(i, 3)]!), at('P2', theirs[Math.min(i, 2)]!)];
      return [
        { ms: 1700, race: r, packets: packets(0), mode: 'build', build: b, reset: true, note: '① ルート構築：線をつなぐ' },
        { ms: 2000, race: built, packets: packets(0), mode: 'route', route: mine, note: '② ルート決定：みんなの線が見える。道を描く' },
        { ms: 500, race: built, packets: packets(1), route: mine.slice(1), routes, note: '③ 実行：全員が同時に進む' },
        { ms: 500, race: built, packets: packets(2), route: mine.slice(2), routes, note: '③ 実行：全員が同時に進む' },
        { ms: 1300, race: built, packets: packets(3), route: mine.slice(3), routes, note: '③ 実行：全員が同時に進む' },
        { ms: 1700, race: r, packets: packets(3), note: '④ 線は全部手持ちに戻って、次のターンへ' },
      ];
    },
  },
  {
    title: '線をつなぐ',
    text: `ルート構築では、点からなぞると、手持ちの線があるかぎり一筆書きで線をつなげます（すでにある線の上は、線を使わずに通れます。点と点の間をタップして「＋ つなぐ」でも可）。なぞったまま1つ前の点へ戻ると、その1本を取りやめます。線は1人${RACE_DEFAULTS.stock}本（手持ちの線）です。実行が終わると、自分のコマから「地点 1まで あと◯本・◯歩」と、次の地点まで足りない線の本数が2秒だけ出ます。まちがえたら上の「↶ 戻す」で、ひとなぞり分を取り消せます。盤面を横に動かすときは、下のスクロールバーか ‹ ›、PCならマウスのホイールを使います。`,
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)]], 1);
      const pk = [at('P1', P(0, 1))];
      const from = P(1, 1);
      return [
        { ms: 700, race: r, packets: pk, mode: 'build', finger: { x: 1.35, y: 1.7, down: false }, reset: true },
        { ms: 450, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 1, down: true } },
        {
          ms: 400, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 0.55, down: true },
          drag: { from, at: dragAt(1, 0.55), to: null },
        },
        {
          ms: 450, race: r, packets: pk, mode: 'build', finger: { x: 1, y: 0, down: true },
          build: build([[P(1, 0), P(1, 1)]]), drag: { from: P(1, 0), at: dragAt(1, 0), to: null },
        },
        {
          ms: 400, race: r, packets: pk, mode: 'build', finger: { x: 1.55, y: 0, down: true },
          build: build([[P(1, 0), P(1, 1)]]), drag: { from: P(1, 0), at: dragAt(1.55, 0), to: null },
        },
        {
          ms: 500, race: r, packets: pk, mode: 'build', finger: { x: 2, y: 0, down: true },
          build: build([[P(1, 0), P(1, 1)], [P(1, 0), P(2, 0)]]), drag: { from: P(2, 0), at: dragAt(2, 0), to: null },
        },
        {
          ms: 1800, race: r, packets: pk, mode: 'build', build: build([[P(1, 0), P(1, 1)], [P(1, 0), P(2, 0)]]),
          finger: { x: 2.4, y: 0.6, down: false }, note: '一筆書きで2本（手持ちの線を2本使う）',
        },
      ];
    },
    practice: {
      mode: 'build',
      task: '点からなぞって、一筆書きで地点 1 まで線をつないでみよう',
      success: 'できました！ 地点 1 までつながりました',
      race: () => course([[P(0, 1), P(1, 1)]], 1),
      done: (race, b) => reachable(race, b, P(0, 1), P(2, 0)),
    },
  },
  {
    title: '線は毎ターン戻ってくる',
    text: `つないだ線と検問は、そのターンの実行が終わると、自動で全部手持ちに戻ります（誰の線も同じ。灰色の初期の線とウイルスの線は残ります）。次のターンは、また${RACE_DEFAULTS.stock}本で前へつなごう。前と同じ所を通りたいときは、もう一度つなぎます。構築中につないだ線をやめたいときは、その線をタップして「つなぐのをやめる」か、手持ちのメーターの「↺ 全部やめる」で戻せます。`,
    scenes: () => {
      const done = moved(course([[P(0, 1), P(1, 1), 'P1'], [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P1']], 1), [['P1', P(2, 0), 1]]);
      const next = moved(course([], 1), [['P1', P(2, 0), 1]]);
      const pk = [at('P1', P(2, 0))];
      const ahead: EdgePair[] = [[P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)]];
      return [
        { ms: 1500, race: done, packets: pk, reset: true, note: '実行が終わった' },
        { ms: 1700, race: next, packets: pk, mode: 'build', note: '次のターン：線は全部手持ちに戻る' },
        { ms: 1900, race: next, packets: pk, mode: 'build', build: build(ahead), note: '戻った線で、また前へつなぐ' },
      ];
    },
  },
  {
    title: '検問（ファイアウォール）',
    text: 'ライバル便の通り道に、自社の検問をこっそり置けます。ルート構築中に点をタップして「🛡 検問を置く」（1人1つまで、線は使いません。中継局とゴールには置けません）。自分にしか見えず、ほかの人の荷物は検査でそのターンは足止め。自社の荷物は顔パスです。ウイルスも検問で足止めできます。引っかかると、その場で全員に見えます。引っかかった人は、代わりに盾をもらえます（くわしくは「盾」のページ）。置いた点をもう一度タップで片づけ、別の点で移せます。検問も線と同じく、ターンの終わりに自動で手持ちに戻るので、毎ターン置き直そう。',
    scenes: () => {
      const r = course([[P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'], [P(0, 1), P(1, 1)]]);
      const trapAt = P(1, 2);
      const set = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: false }] };
      const sprung = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: true }] };
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P2', theirs]]);
      const pk = (p2: Point, trapped = false): RacePacketView[] => [
        at('P1', P(0, 1)),
        { ...at('P2', p2), ...(trapped ? { trapped } : {}) },
      ];
      return [
        { ms: 900, race: r, packets: pk(P(0, 2)), mode: 'build', reset: true, note: '相手が通りそうな点を狙う' },
        { ms: 500, race: r, packets: pk(P(0, 2)), mode: 'build', finger: { x: 1, y: 2, down: true }, selectedNode: trapAt },
        { ms: 1200, race: r, packets: pk(P(0, 2)), mode: 'build', finger: { x: 1.3, y: 1.6, down: false }, selectedNode: trapAt },
        {
          ms: 1300, race: r, packets: pk(P(0, 2)), mode: 'build', build: { adds: [], trap: trapAt },
          note: '置いた（自分にしか見えない）',
        },
        { ms: 700, race: set, packets: pk(P(0, 2)), routes, note: '実行：相手が進む' },
        { ms: 2200, race: sprung, packets: pk(P(1, 2), true), routes, note: '検問にかかると、このターンはそこで足止め' },
        { ms: 2200, race: sprung, packets: pk(P(1, 2), true), routes, shields: ['P2'], note: '引っかかった相手は、代わりに盾（水色のマーク）をもらう' },
      ];
    },
    practice: {
      mode: 'build',
      task: '相手（ピンク）の線の上の点をタップして、検問を置こう',
      success: 'できました！ 相手がここを通ると足止めされます',
      race: () => course([[P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'], [P(2, 2), P(3, 2), 'P2'], [P(0, 1), P(1, 1)]]),
      done: (_, b) => !!b.trap && [P(1, 2), P(2, 2), P(3, 2)].some((q) => samePoint(q, b.trap!)),
    },
  },
  {
    title: 'ほかの人の線も通れる',
    text: 'つないだ線は、誰の線でも全員が通れます。ほかの人がつなぐ線は構築の締め切りまで見えませんが、ルート決定ではもう使えます。相手がどこにつなぎそうかを読んで、自分の線を節約したり、相手の線の先へつないだりしよう。相手が前のターンに通った道は、盤面にうっすら点線で出ます（読みの手がかりに）。すでに線がある所には、つなげません（そのまま通れます）。',
    scenes: () => {
      const base = course([[P(0, 1), P(1, 1)]]);
      const shown = course([[P(0, 1), P(1, 1)], [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P2'], [P(2, 0), P(3, 0), 'P2']]);
      const pk = [at('P1', P(0, 1)), at('P2', P(0, 2))];
      const way = [P(0, 1), P(1, 1), P(1, 0), P(2, 0)];
      return [
        {
          ms: 1700, race: base, packets: pk, mode: 'build', build: build([[P(1, 1), P(1, 0)]]), reset: true,
          note: '相手の線を当てにして、1本だけつなぐ',
        },
        { ms: 1600, race: shown, packets: pk, note: '締め切り：相手（ピンク）の線が見えた' },
        { ms: 2000, race: shown, packets: pk, mode: 'route', route: way, note: '相手の線も通って地点 1 へ' },
      ];
    },
    practice: {
      mode: 'route',
      task: '相手（ピンク）の線も通って、地点 1 を通ってゴールまで道を描こう',
      success: 'できました！ 相手の線のおかげで、ゴールまで届きました',
      race: () =>
        course([
          [P(0, 1), P(1, 1)], [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P2'], [P(2, 0), P(3, 0), 'P2'],
          [P(3, 0), P(3, 1), 'P2'], [P(3, 1), P(4, 1)],
        ]),
      done: (race, _, route) => checkpointsOnRoute(race, 'P1', route).includes(1),
    },
  },
  {
    title: 'ルートを描く',
    text: 'ルート決定では、自分のコマから線の上をなぞって、一筆書きで道を描きます。途中で離しても、矢印の先から続けて描けます。道の途中の点を押すとそこまで戻せ、「けす」で描き直せます。',
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)], [P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)]], 1);
      const pk = [at('P1', P(0, 1))];
      const full = [P(0, 1), P(1, 1), P(1, 0), P(2, 0), P(3, 0), P(3, 1), P(4, 1)];
      const s = (n: number, ms: number, finger: { x: number; y: number; down: boolean }, note?: string): Scene => ({
        ms, race: r, packets: pk, mode: 'route', route: full.slice(0, n), finger, ...(note ? { note } : {}),
      });
      return [
        { ...s(1, 900, { x: 0.3, y: 1.6, down: false }, 'コマからなぞる'), reset: true },
        s(1, 350, { x: 0, y: 1, down: true }, 'コマからなぞる'),
        s(2, 350, { x: 1, y: 1, down: true }, 'コマからなぞる'),
        s(3, 350, { x: 1, y: 0, down: true }, 'コマからなぞる'),
        s(4, 700, { x: 2, y: 0, down: true }, 'コマからなぞる'),
        s(4, 1200, { x: 2.3, y: 0.7, down: false }, '離しても大丈夫'),
        s(4, 600, { x: 2, y: 0, down: true }, '矢印の先から続ける'),
        s(5, 350, { x: 3, y: 0, down: true }, '矢印の先から続ける'),
        s(6, 350, { x: 3, y: 1, down: true }, '矢印の先から続ける'),
        s(7, 1800, { x: 4, y: 1, down: true }, 'ゴールまでつながった！'),
      ];
    },
    practice: {
      mode: 'route',
      task: '自分のコマから線をなぞって、地点 1 を通ってゴールまで道を描こう',
      success: 'できました！ ゴールまでの道ができました',
      race: () =>
        course([
          [P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)], [P(2, 0), P(3, 0)], [P(3, 0), P(3, 1)], [P(3, 1), P(4, 1)],
          [P(1, 1), P(2, 1)], [P(2, 1), P(3, 1)],
        ], 1),
      done: (race, _, route) => checkpointsOnRoute(race, 'P1', route).includes(1),
    },
  },
  {
    title: 'ウイルス',
    text: 'コースのところどころに、最初からウイルスがいます。ルート構築の締め切りごとに勝手に回線を2本まで張り（赤いとぎれ線。ターンが終わっても消えません）、実行中は回線の上を3歩までうろつきます。あなたの回線も通るので、近くに回線を敷くほど危なくなります。中継局と宛先は安全地帯（緑の枠と盾のマーク）で、ウイルスは入れず、回線も張れません。検問を踏むと、そのターンは止まります。荷物がぶつかると（すれ違いも）データ破損で、最後に通った中継局から再送。ぶつけたウイルスは1ターン休みます。',
    scenes: () => {
      const VP = P(3, 1);
      const before = course([[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1), 'P1']], 1);
      const lines = course(
        [[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1), 'P1'], [P(2, 1), VP, 'P1'], [VP, P(3, 2), VIRUS_LAYER], [VP, P(3, 0), VIRUS_LAYER]],
        1,
      );
      const mine = [P(0, 1), P(1, 1), P(2, 1)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine]]);
      const at1 = (p: Point) => [at('P1', p)];
      return [
        {
          ms: 1700, race: withVirus(before, virus(VP, 'active')), packets: at1(P(0, 1)), mode: 'build',
          build: build([[P(2, 1), VP]]), reset: true, note: 'ウイルスの点に回線をつなぐと、ウイルスの通り道にもなる…',
        },
        { ms: 1800, race: withVirus(lines, virus(VP, 'active')), packets: at1(P(0, 1)), mode: 'route', route: mine, danger: true, note: '締め切りでウイルスも回線を2本張る（赤いとぎれ線）。赤い所は危ない範囲' },
        { ms: 600, race: withVirus(lines, virus(P(2, 1), 'active')), packets: at1(P(1, 1)), route: mine.slice(1), routes, note: '実行：ウイルスも同時に動く' },
        {
          ms: 1600, race: withVirus(lines, virus(P(1, 1), 'resting')), packets: at1(P(2, 1)), routes, infected: ['P1'],
          note: 'すれ違った！ データ破損',
        },
        { ms: 1800, race: withVirus(lines, virus(P(1, 1), 'resting')), packets: at1(P(0, 1)), note: '最後に通った中継局（なければスタート）から再送' },
      ];
    },
    practice: {
      mode: 'build',
      task: 'ウイルスが次に進みそうな点をタップして、検問でふさごう',
      success: 'できました！ ウイルスが踏むと、このターンはそこで止まります',
      race: () =>
        withVirus(
          course([[P(0, 1), P(1, 1)], [P(1, 1), P(2, 1), 'P1'], [P(2, 1), P(3, 1), 'P1'], [P(3, 1), P(3, 2), VIRUS_LAYER]], 1),
          virus(P(3, 1), 'active'),
        ),
      done: (_, b) => !!b.trap && [P(2, 1), P(3, 2)].some((q) => samePoint(q, b.trap!)),
    },
  },
  {
    title: '盾',
    text: 'ほかの人の検問に引っかかると、検査済みのしるしに盾を1つもらえます（コマの左上の水色のマーク。全員に見えます）。持てるのは1つまでで、使うまで次のターン以降も持ち越します。盾を持ったままウイルスにぶつかると、盾が消えて再送されません。そのターンはそこで止まり、その実行の間はもうウイルスにぶつかりません。ぶつかったウイルスは休まず、1つ前にいた点へはじかれます。検問で相手を止めると盾を渡すことにもなるので、すでに盾を持っている相手を狙うのも手です。',
    scenes: () => {
      const r = course([[P(0, 1), P(1, 1), 'P1'], [P(1, 1), P(2, 1)], [P(2, 1), P(3, 1), VIRUS_LAYER]], 1);
      const mine = [P(0, 1), P(1, 1)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine]]);
      const at1 = (p: Point) => [at('P1', p)];
      return [
        {
          ms: 1800, race: withVirus(r, virus(P(3, 1), 'active')), packets: at1(P(0, 1)), mode: 'route', route: mine, danger: true,
          shields: ['P1'], reset: true, note: '検問に引っかかって、盾（水色のマーク）を持っている',
        },
        { ms: 700, race: withVirus(r, virus(P(2, 1), 'active')), packets: at1(P(1, 1)), routes, shields: ['P1'], note: '実行：ウイルスが近づく…' },
        { ms: 500, race: withVirus(r, virus(P(1, 1), 'active')), packets: at1(P(1, 1)), routes, shields: ['P1'], note: 'ぶつかった！' },
        {
          ms: 2200, race: withVirus(r, virus(P(2, 1), 'active')), packets: at1(P(1, 1)), shielded: ['P1'],
          note: '盾が消えて、再送なし。ウイルスは来た点へはじかれる',
        },
        { ms: 1800, race: withVirus(r, virus(P(2, 1), 'active')), packets: at1(P(1, 1)), note: 'このターンはここで止まる。次のターンから、また進める' },
      ];
    },
  },
  {
    title: '電子署名',
    text: 'アイテムは試合の前に、検問か電子署名のどちらか1つを選びます。電子署名を選ぶと、その試合では検問を置けない代わりに、ほかの人の検問を1回だけ素通りできます（使うまで持ち越し。止まらないので盾はもらいません）。素通りしたターンは、道の最後の1歩を進めません。持っている人はコマの左下の紫のペン先で全員に見えるので、相手は別の人を狙うかもしれません。オンライン対戦では1日3回まで、CPU対戦では何回でも選べます。',
    scenes: () => {
      const r = course([[P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'], [P(2, 2), P(3, 2), 'P2'], [P(0, 1), P(1, 1)]]);
      const trapAt = P(1, 2);
      const set = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: false }] };
      const seen = { ...r, traps: [{ owner: 'P1', at: trapAt, revealed: true }] };
      const theirs = [P(0, 2), P(1, 2), P(2, 2), P(3, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P2', theirs]]);
      const pk = (p2: Point): RacePacketView[] => [at('P1', P(0, 1)), at('P2', p2)];
      return [
        {
          ms: 2200, race: set, packets: pk(P(0, 2)), routes, signatures: ['P2'], reset: true,
          note: '相手（ピンク）は電子署名（左下の紫のペン先）を持っている',
        },
        { ms: 1600, race: seen, packets: pk(P(1, 2)), routes, signed: ['P2'], note: 'あなたの検問を素通り！ 署名は使い切り' },
        { ms: 600, race: seen, packets: pk(P(2, 2)), routes, note: 'あなたの検問を素通り！ 署名は使い切り' },
        { ms: 2400, race: seen, packets: pk(P(2, 2)), routes, note: 'その代わり、このターンは道の最後の1歩を進めない' },
      ];
    },
  },
  {
    title: 'VPN',
    text: 'アイテムに VPN を選ぶと、1試合に1回だけ、構築で「VPN」ボタンを押してから線をつなげます。そのターンにつないだ線と、なぞった白い初期線（最大6本）が自分専用の線になり、ほかの人もウイルスも通れません。自分専用の線の上では、ほかの人の検問にも止められず、特急で駆け抜けます。VPN になるのはそのターンだけ。ウイルスの線は VPN にできず、VPN を選んだ試合では検問を置けません。持っている人はコマの左下の金色の鍵で全員に見えます。回数は電子署名と合わせて、オンライン対戦では1日3回まで、CPU対戦では何回でも。',
    scenes: () => {
      const mine = [P(0, 1), P(1, 1), P(1, 0), P(2, 0), P(3, 0)];
      const base = course([[P(0, 1), P(1, 1), 'P1'], [P(1, 1), P(1, 0), 'P1'], [P(1, 0), P(2, 0), 'P1'], [P(2, 0), P(3, 0), 'P1'], [P(0, 2), P(1, 2)], [P(1, 2), P(1, 1)]]);
      const vpnKeys = new Set(mine.slice(1).map((q, i) => edgeKey(mine[i]!, q)));
      const r: RaceState = { ...base, edges: base.edges.map((e) => (vpnKeys.has(edgeKey(e.a, e.b)) ? { ...e, vpn: 'P1' } : e)) };
      const trap = { ...r, traps: [{ owner: 'P2', at: P(1, 0), revealed: true }] };
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine], ['P2', [P(0, 2), P(1, 2), P(1, 1)]]]);
      const pk = (i: number, p2: Point): RacePacketView[] => [at('P1', mine[i]!), at('P2', p2)];
      const step = (i: number, ms: number, note: string): Scene => ({
        ms, race: moved(trap, [['P1', mine[i]!, i >= 3 ? 1 : 0], ['P2', P(1, 1), 0]]), packets: pk(i, P(1, 1)), route: mine.slice(i), routes, express: ['P1'], note,
      });
      return [
        { ms: 2400, race: r, packets: pk(0, P(0, 2)), vpns: ['P1'], route: mine, reset: true, note: 'VPN の線（金色に光る管）は、あなた専用' },
        { ms: 2000, race: trap, packets: pk(0, P(1, 1)), route: mine, note: 'ピンクもウイルスも、この線は通れない' },
        step(1, 420, '検問があっても止まらない。特急で駆け抜ける！'),
        step(2, 420, '検問があっても止まらない。特急で駆け抜ける！'),
        step(3, 420, '検問があっても止まらない。特急で駆け抜ける！'),
        { ...step(4, 2000, 'VPN はそのターンだけ。1試合に1回'), express: [] },
      ];
    },
  },
  {
    title: '実行',
    text: `全員が決めた道を最後まで同時に進みます。コマどうしはぶつからず、同じ点にも入れます。ほかの人の中継局は素通りします。同じターンに届いたら少ない歩数の人が上。${RACE_DEFAULTS.maxTurns}ターンで決着しなければ、進み具合で順位が決まります。`,
    scenes: () => {
      const r = course([
        [P(0, 1), P(1, 1)], [P(1, 1), P(1, 0)], [P(1, 0), P(2, 0)],
        [P(0, 2), P(1, 2), 'P2'], [P(1, 2), P(2, 2), 'P2'],
      ]);
      const mine = [P(0, 1), P(1, 1), P(1, 0), P(2, 0)];
      const theirs = [P(0, 2), P(1, 2), P(2, 2)];
      const routes = new Map<PlayerId, readonly Point[]>([['P1', mine], ['P2', theirs]]);
      const s = (i: number, ms: number, note: string): Scene => {
        const m = Math.min(i, 3);
        const t = Math.min(i, 2);
        return {
          ms,
          race: moved(r, [['P1', mine[m]!, m >= 3 ? 1 : 0], ['P2', theirs[t]!, t >= 2 ? 1 : 0]]),
          packets: [at('P1', mine[m]!), at('P2', theirs[t]!)],
          route: mine.slice(m),
          routes,
          note,
        };
      };
      return [
        { ...s(0, 1200, '点線はほかの人の道'), reset: true },
        s(1, 500, '点線はほかの人の道'),
        s(2, 600, '点線はほかの人の道'),
        s(3, 1800, 'どちらも自分の中継局 1 を通過 ✓'),
      ];
    },
  },
];

const noop = () => {};

/** 場面を順に見せてループする */
function DemoPlayer({ demo }: { demo: Demo }) {
  const scenes = useMemo(() => demo.scenes(), [demo]);
  const [step, setStep] = useState({ index: 0, loop: 0 });
  const scene = scenes[step.index]!;
  useEffect(() => {
    const id = setTimeout(
      () =>
        setStep((s) =>
          s.index + 1 >= scenes.length ? { index: 0, loop: s.loop + 1 } : { index: s.index + 1, loop: s.loop },
        ),
      scene.ms,
    );
    return () => clearTimeout(id);
  }, [step, scene.ms, scenes.length]);

  // reset の場面に来たら盤面を作り直す（パケットが逆戻りして見えないように）
  const resets = scenes.slice(0, step.index + 1).filter((s) => s.reset).length;
  const epoch = step.loop * scenes.length + resets;
  const { width, height } = boardSize({ width: W, height: H });
  const finger = scene.finger;

  return (
    <div className="demo">
      <div className="demo-board-wrap" aria-hidden="true">
        <RaceBoard
          key={epoch}
          className="demo-board"
          race={scene.race}
          packets={scene.packets}
          me="P1"
          mode={scene.mode ?? 'view'}
          build={scene.build ?? null}
          route={scene.route ?? null}
          routes={scene.routes ?? null}
          danger={scene.danger ? virusReach(scene.race) : null}
          infected={scene.infected ?? []}
          shields={scene.shields ?? []}
          shielded={scene.shielded ?? []}
          signatures={scene.signatures ?? []}
          signed={scene.signed ?? []}
          vpns={scene.vpns ?? []}
          express={scene.express ?? []}
          onDraw={noop}
          onCancelAdds={noop}
          onTrap={noop}
          onRoute={noop}
          demo={{ drag: scene.drag ?? null, selected: scene.selected ?? null, selectedNode: scene.selectedNode ?? null }}
        />
        {finger && (
          <span
            className={`demo-finger ${finger.down ? 'down' : ''}`}
            style={{ left: `${(toPx(finger.x) / width) * 100}%`, top: `${(toPx(finger.y) / height) * 100}%` }}
          />
        )}
      </div>
      <div className="demo-note" aria-live="polite">{scene.note ?? ' '}</div>
    </div>
  );
}

/** 「やってみる」の盤面。本物の盤面を操作でき、課題ができたら合格を出す */
function PracticeBoard({ practice }: { practice: Practice }) {
  const [round, setRound] = useState(0);
  const race = useMemo(() => practice.race(), [practice]);
  const draft = useBuildDraft(race, 'P1', practice.mode === 'build', String(round));
  const start = race.packets.find((x) => x.player === 'P1')!.position;
  const [route, setRoute] = useState<readonly Point[]>([start]);
  const cleared = practice.done(race, draft.build, route);
  useBuildFeel(draft.build, String(round));
  useRouteFeel(race, 'P1', route, String(round));
  // 課題ができたら、ごほうびの音（道はゴールに届いた音が鳴るので、構築の課題だけ）
  const wasCleared = useRef(cleared);
  useEffect(() => {
    if (cleared && !wasCleared.current && practice.mode === 'build') feelReachGoal();
    wasCleared.current = cleared;
  }, [cleared, practice.mode]);
  const hand = stockAfter(race, 'P1', draft.build);
  const retry = () => {
    setRound((n) => n + 1);
    setRoute([start]);
  };
  // 盤面をなぞってもカードがめくれないように
  const stop = (e: PointerEvent) => e.stopPropagation();
  return (
    <div className="demo practice" onPointerDown={stop} onPointerUp={stop}>
      <p className={`practice-task ${cleared ? 'cleared' : ''}`}>{cleared ? `✓ ${practice.success}` : practice.task}</p>
      <RaceBoard
        key={round}
        className="demo-board"
        race={race}
        packets={race.packets.map((x) => at(x.player, x.position))}
        me="P1"
        mode={practice.mode}
        build={practice.mode === 'build' ? draft.build : null}
        route={practice.mode === 'route' ? route : null}
        onDraw={draft.draw}
        onStroke={draft.stroke}
        onStrokeEnd={draft.strokeEnd}
        onCancelAdds={draft.cancelAdds}
        onTrap={draft.trap}
        onRoute={setRoute}
      />
      <div className="practice-foot">
        <span className="practice-hand">{practice.mode === 'build' ? `手持ちの線 ${hand}本` : `${route.length - 1} 歩`}</span>
        <button className="ghost" onClick={retry}>
          やり直す
        </button>
      </div>
      {draft.notice && <p className="practice-notice">{draft.notice}</p>}
    </div>
  );
}

/**
 * 遊び方のカード。← → かスワイプでめくる。
 * onFinish を渡すと（チュートリアル）、最初と最後で折り返さず、最後のカードの → が「はじめる」になる。
 */
export function RulesGuide({
  onFinish,
  count,
  initial = 0,
  finishLabel = 'はじめる',
}: {
  onFinish?: () => void;
  /** 先頭から何枚だけ見せるか（チュートリアルの最初の説明は2枚。省略なら全部） */
  count?: number;
  /** 最初に開くカード（0 から） */
  initial?: number;
  /** 最後のカードのボタン */
  finishLabel?: string;
} = {}) {
  const DEMOS = count === undefined ? ALL_DEMOS : ALL_DEMOS.slice(0, count);
  const [index, setIndex] = useState(initial);
  const [trying, setTrying] = useState(false);
  const demo = DEMOS[index]!;
  // カードをめくったら、お手本から見せる。ページ送りは下に固定しているので、めくったカードは一番上から表示する
  useEffect(() => {
    setTrying(false);
    window.scrollTo(0, 0);
  }, [index]);
  const last = index === DEMOS.length - 1;
  const go = (delta: number) =>
    setIndex((i) => (onFinish ? Math.min(DEMOS.length - 1, Math.max(0, i + delta)) : (i + delta + DEMOS.length) % DEMOS.length));
  const swipe = useRef<number | null>(null);

  const onPointerDown = (e: PointerEvent) => {
    swipe.current = e.clientX;
  };
  const onPointerUp = (e: PointerEvent) => {
    if (swipe.current === null) return;
    const dx = e.clientX - swipe.current;
    swipe.current = null;
    if (Math.abs(dx) > 40) go(dx < 0 ? 1 : -1);
  };

  return (
    <div className="guide" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => (swipe.current = null)}>
      <div className="guide-head">
        <span className="guide-step">
          {index + 1}/{DEMOS.length}
        </span>
        <strong>{demo.title}</strong>
      </div>
      {trying && demo.practice ? <PracticeBoard key={index} practice={demo.practice} /> : <DemoPlayer key={index} demo={demo} />}
      <p className="guide-text">{count !== undefined && demo.short ? demo.short : demo.text}</p>
      {demo.practice && (
        <button className={`try-btn ${trying ? '' : 'primary'}`} onClick={() => setTrying((t) => !t)}>
          {trying ? '▶ お手本を見る' : '✋ やってみる'}
        </button>
      )}
      <div className="guide-nav">
        <button onClick={() => go(-1)} aria-label="前へ" disabled={!!onFinish && index === 0}>←</button>
        <span className="guide-dots" role="tablist" aria-label="遊び方のページ">
          {DEMOS.map((d, i) => (
            <button
              key={d.title}
              role="tab"
              aria-selected={i === index}
              aria-label={d.title}
              className={i === index ? 'on' : ''}
              onClick={() => setIndex(i)}
            />
          ))}
        </span>
        {onFinish && last ? (
          <button className="primary guide-finish" onClick={onFinish}>{finishLabel}</button>
        ) : (
          <button onClick={() => go(1)} aria-label="次へ">→</button>
        )}
      </div>
    </div>
  );
}
