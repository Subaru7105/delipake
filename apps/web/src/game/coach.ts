/**
 * 初めて遊ぶ人への操作の案内の進み方（画面は components/Coach.tsx）。
 *
 * 0 つなぐ → 1 向き → 2 手番終了 →（次の自分の手番で）3 切る → 4 おしまい
 */
export const COACH_DONE = 4;

export const COACH_STEPS: readonly { readonly title: string; readonly body: string; readonly next?: boolean }[] = [
  { title: '線をつなぐ', body: '点から隣の点へ、指でなぞってみましょう。線がつながる予定になります' },
  { title: '進む方向を選ぶ', body: '下のスティックで、パケットが進む向きを選びます（他の人には見えません）', next: true },
  { title: '手番を終える', body: '「手番終了（確定）」で決まります。全員の番が終わると、全員が1マス進みます' },
  { title: '線を切る', body: '線をタップすると「✂ 切る」が出ます。相手の通り道を切ることもできます', next: true },
];

/** 自分の手番の中の操作で進める：つないだら向きへ、向きを変えたら手番終了へ、切ったらおしまい */
export function coachAfterEdit(
  stage: number,
  edit: { readonly adds: number; readonly removing: boolean; readonly aimChanged: boolean },
): number {
  if (stage === 0 && edit.adds > 0) return 1;
  if (stage === 1 && edit.aimChanged) return 2;
  if (stage === 3 && edit.removing) return COACH_DONE;
  return stage;
}

/**
 * 自分の手番が終わったとき：向き・手番終了の案内の途中なら、次の手番で「切る」の案内へ。
 * 「切る」の案内を見た手番が終わればおしまい。つなぐ前に終えたときは、次の手番でもう一度つなぐ案内を出す。
 */
export function coachAfterTurn(stage: number): number {
  if (stage === 1 || stage === 2) return 3;
  if (stage === 3) return COACH_DONE;
  return stage;
}

/** 「わかった」を押したとき：向きの案内なら手番終了の案内へ、切る案内ならおしまい */
export function coachAcknowledge(stage: number): number {
  return stage === 1 ? 2 : COACH_DONE;
}

/** 保存しておいた値を読む。壊れた値なら最初から */
export function parseCoachStage(raw: string | null): number {
  const v = Number(raw);
  return raw !== null && Number.isInteger(v) && v >= 0 && v <= COACH_DONE ? v : 0;
}
