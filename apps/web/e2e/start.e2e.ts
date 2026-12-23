import { expect, test, type Page } from '@playwright/test';

/**
 * ゲームを開始して1ターン進められるかを、本物のブラウザで確かめる。
 * 画面の切り替えで落ちる不具合（新しいブラウザの scrollTo が Promise を返し、React が後片付けの関数と取り違えた）は、
 * 本物のブラウザでしか起きなかったので、ここで捕まえる。
 */

/** ページで起きたエラー（捕まえていない例外と console.error）を集める */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

/** チュートリアルを見終えた状態にする（タイトルから始まる） */
async function skipTutorial(page: Page) {
  await page.addInitScript(() => localStorage.setItem('delipake.tutorial.v1', 'done'));
}

/** 「対戦する」で CPU対戦の準備画面を開き（CPUだけのサイト）、CPUを足して始める。timer=false なら制限時間なしにする */
async function startCpu(page: Page, { bots = 3, timer = true } = {}) {
  await page.getByRole('button', { name: /^対戦する/ }).click();
  for (let i = 0; i < bots; i++) await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  if (!timer) await page.getByRole('checkbox', { name: /制限時間あり/ }).uncheck();
  await page.getByRole('button', { name: '対戦開始' }).click();
}

test('初めて開くとチュートリアルから始まり、スキップしてゲームを開始できる', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ようこそ！' })).toBeVisible();
  await page.getByRole('button', { name: 'スキップ' }).click();

  await startCpu(page);
  const panel = page.locator('.phase-panel');
  await expect(panel).toContainText('ルート構築');
  await expect(page.locator('svg.race-board')).toBeVisible();
  expect(errors).toEqual([]);
});

/** 盤面の点 (x, y) の画面上の位置 */
async function boardPoint(page: Page, x: number, y: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ([bx, by]) => {
      const svg = document.querySelector('svg.race-board') as SVGSVGElement;
      const pt = svg.createSVGPoint();
      pt.x = 60 + bx! * 100;
      pt.y = 60 + by! * 100;
      const s = pt.matrixTransform(svg.getScreenCTM()!);
      return { x: s.x, y: s.y };
    },
    [x, y],
  );
}

/** 自分（P1）のコマの行 */
async function myRow(page: Page): Promise<number> {
  const style = await page.locator('.race-packet').first().getAttribute('style');
  const y = Number(/translate\([^,]+,\s*([\d.]+)px\)/.exec(style ?? '')![1]);
  return Math.round((y - 60) / 100);
}

/** 盤面を点から点へなぞる */
async function trace(page: Page, points: readonly [number, number][]) {
  const first = await boardPoint(page, ...points[0]!);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  for (const p of points.slice(1)) {
    const q = await boardPoint(page, ...p);
    await page.mouse.move(q.x, q.y, { steps: 6 });
  }
  await page.mouse.up();
}

test('チュートリアル：説明2枚のあと、本物の盤面で線・検問・道を1つずつ練習できる', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ようこそ！' })).toBeVisible();
  await page.getByRole('button', { name: '次へ' }).click();
  await page.getByRole('button', { name: '練習をはじめる ▶' }).click();

  // 練習試合：制限時間なし・一時停止の代わりに「？」と「おわる」
  const coach = page.locator('.coach');
  await expect(coach).toContainText('線をつなごう');
  await expect(page.locator('.timer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '一時停止' })).toHaveCount(0);

  // くわしいルールを開いて戻る
  await page.getByRole('button', { name: 'くわしいルール' }).click();
  await expect(page.getByRole('dialog', { name: 'くわしいルール' })).toContainText('3/12');
  await page.getByRole('button', { name: '練習にもどる' }).click();

  // 開始の演出（ゴールまで流して戻る）が終わってから、線をなぞる
  await page.waitForTimeout(3_500);
  const row = await myRow(page);
  await trace(page, [[0, row], [1, row], [2, row], [3, row]]);
  await expect(coach).toContainText('検問を置こう');

  // 光っている点をタップして、検問を置く
  const hint = page.locator('.coach-hint');
  await expect(hint).toHaveCount(1);
  const box = (await hint.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole('button', { name: '🛡 検問を置く' }).click();
  await expect(coach).toContainText('「準備OK」を押そう');

  await page.locator('.phase-panel .end-turn').click();
  await expect(coach).toContainText('進む道を描こう', { timeout: 10_000 });
  await trace(page, [[0, row], [1, row], [2, row], [3, row]]);
  await expect(coach).toContainText('「この道で決定」を押そう');
  await page.getByRole('button', { name: 'この道で決定' }).click();
  await expect(coach).toContainText('実行！');

  // 2ターン目の構築で「基本はこれだけ！」。続けるとコーチは消える
  await expect(coach).toContainText('基本はこれだけ！', { timeout: 30_000 });
  await page.getByRole('button', { name: 'このまま続ける' }).click();
  await expect(coach).toHaveCount(0);

  // 練習を終えるとタイトルへ。「続きから」は出ない（練習は保存しない）
  await page.getByRole('button', { name: '練習を終える' }).click();
  await expect(page.getByRole('button', { name: /^対戦する/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /続きから/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('タイトルから開始して、構築 → ルート決定 → 実行 → 次のターンまで進める', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');

  // 制限時間なしにして、締め切りを自分で押す
  await startCpu(page, { timer: false });
  await expect(page.locator('.phase-panel.tone-build')).toContainText('ルート構築');

  // 「準備OK」は押すとキャンセル待ちになり、数秒後にそのまま締め切る
  const ready = page.locator('.phase-panel .end-turn');
  await ready.click();
  await expect(ready).toHaveText(/キャンセル（\d秒後に締め切り）/);
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();

  await expect(page.locator('.phase-panel.tone-route')).toContainText('ルート決定', { timeout: 10_000 });
  await page.getByRole('button', { name: /ここで待つ|この道で決定/ }).click();
  // 実行が終わると、次のターンの構築に戻る
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel('ターン 2/12')).toBeVisible();
  expect(errors).toEqual([]);
});

test('「準備OK」は、締め切り前にもう一度押すとキャンセルできる', async ({ page }) => {
  await skipTutorial(page);
  await page.goto('/');
  await startCpu(page, { timer: false });
  const ready = page.locator('.phase-panel .end-turn');
  await expect(ready).toHaveText('準備OK（締め切る）', { timeout: 10_000 });
  await ready.click();
  await expect(ready).toHaveText(/キャンセル/);
  await ready.click();
  await expect(ready).toHaveText('準備OK（締め切る）');
  // 締め切りの時間が過ぎても、構築のまま
  await page.waitForTimeout(5_500);
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();
  await expect(ready).toHaveText('準備OK（締め切る）');
});

test('チュートリアルを開いて閉じ、もう一度ゲームを開始できる（画面の切り替え）', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('button', { name: /チュートリアル/ }).click();
  await expect(page.getByRole('heading', { name: 'チュートリアル' })).toBeVisible();
  await page.getByRole('button', { name: 'とじる' }).click();
  await startCpu(page);
  await expect(page.locator('.phase-panel')).toContainText('ルート構築');
  expect(errors).toEqual([]);
});

test('CPU対戦の途中で再読み込みしても、タイトルの「続きから」で同じターンに戻れる', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await startCpu(page, { timer: false });
  await page.locator('.phase-panel .end-turn').click();
  await expect(page.locator('.phase-panel.tone-route')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: /ここで待つ|この道で決定/ }).click();
  await expect(page.getByLabel('ターン 2/12')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();

  // うっかり再読み込み → タイトルに「続きから」が出る
  await page.reload();
  const resume = page.getByRole('button', { name: /続きから/ });
  await expect(resume).toContainText('ターン 2/12');
  await resume.click();
  await expect(page.getByLabel('ターン 2/12')).toBeVisible();
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();
  // 制限時間なしの設定も引き継ぐ（残り時間のバーを出さない）
  await expect(page.locator('.phase-panel .end-turn')).toHaveText('準備OK（締め切る）');
  expect(errors).toEqual([]);
});

test('試合中は引っぱって更新を止めて右上の再読み込みボタンで戻れ、一時停止から「タイトルへ」と「対戦を終了」を選べる', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  const html = page.locator('html');
  // タイトルではブラウザの「引っぱって更新」をそのまま使える
  await expect(html).not.toHaveClass(/no-pull/);
  await startCpu(page, { timer: false });
  await expect(html).toHaveClass(/no-pull/);

  // 再読み込みボタン → 確認せずに読み込み直し、タイトルを挟まずに同じ試合へ戻る
  await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: '画面を再読み込み' }).click()]);
  await expect(page.getByLabel('ターン 1/12')).toBeVisible();
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();

  // 一時停止 →「タイトルへ」：途中経過は残り、「続きから」が出る
  await page.getByRole('button', { name: '一時停止' }).click();
  await page.getByRole('button', { name: 'タイトルへ' }).click();
  await expect(html).not.toHaveClass(/no-pull/);
  await page.getByRole('button', { name: /続きから/ }).click();

  // 一時停止 →「対戦を終了」→ 確認：途中経過が消え、「続きから」は出ない
  await page.getByRole('button', { name: '一時停止' }).click();
  await page.getByRole('button', { name: '対戦を終了' }).click();
  await page.getByRole('button', { name: 'もどる' }).click();
  await expect(page.getByText('一時停止中')).toBeVisible();
  await page.getByRole('button', { name: '対戦を終了' }).click();
  await page.getByRole('button', { name: '終了する' }).click();
  await expect(page.getByRole('button', { name: /^対戦する/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /続きから/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', { name: /^対戦する/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /続きから/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('CPU対戦の準備は、待合室と同じ枠でCPUを足し外しでき、次回も同じ人数から始まる', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();

  const start = page.getByRole('button', { name: /対戦開始|開始できます/ });
  await expect(start).toBeDisabled();
  await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  await expect(page.locator('.players.lobby [data-kind=cpu]')).toHaveCount(2);
  await expect(start).toBeEnabled();
  // 枠をタップすると詳細が開く。外せるのは最後に足したCPUだけ（その詳細に「外す」がある）
  await page.getByRole('button', { name: 'ハコスケの詳細' }).click();
  await expect(page.getByRole('dialog', { name: 'ハコスケの詳細' })).toContainText('CPU');
  await expect(page.getByRole('button', { name: /を外す$/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'ガムテの詳細' }).click();
  await page.getByRole('button', { name: 'ガムテを外す' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.players.lobby [data-kind=cpu]')).toHaveCount(1);

  await page.getByRole('button', { name: '← タイトルへ' }).click();
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await expect(page.locator('.players.lobby [data-kind=cpu]')).toHaveCount(1);
  await start.click();
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();
  expect(errors).toEqual([]);
});

test('CPU対戦の準備でアイテムに電子署名を選ぶと、構築で検問の代わりに署名の残りが出て、検問は置けない', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();
  // 自分の枠をタップすると詳細が開き、そこでアイテムを選べる
  await page.getByRole('button', { name: 'あなたの詳細' }).click();
  const dialog = page.getByRole('dialog', { name: 'あなたの詳細' });
  const signature = dialog.getByRole('button', { name: /電子署名/ });
  await expect(signature).toHaveAttribute('aria-pressed', 'false');
  await signature.click();
  await expect(signature).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  await page.getByRole('button', { name: '対戦開始' }).click();

  const panel = page.locator('.phase-panel.tone-build');
  await expect(panel).toContainText('電子署名 あり');
  await expect(panel).not.toContainText('検問 手持ち');
  // 次回も同じアイテムから始まる
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await page.getByRole('button', { name: 'あなたの詳細' }).click();
  await expect(page.getByRole('dialog', { name: 'あなたの詳細' }).getByRole('button', { name: /電子署名/ })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('アイテムに VPN を選ぶと、構築の VPN ボタンで自分専用の線を作れ、1試合1回で使い切る', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await page.getByRole('button', { name: 'あなたの詳細' }).click();
  await page.getByRole('dialog', { name: 'あなたの詳細' }).getByRole('button', { name: /VPN/ }).click();
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  await page.getByRole('checkbox', { name: /制限時間あり/ }).uncheck();
  await page.getByRole('button', { name: '対戦開始' }).click();

  const panel = page.locator('.phase-panel.tone-build');
  const vpn = panel.getByRole('button', { name: /^VPN/ });
  await expect(vpn).toHaveAttribute('aria-pressed', 'false');
  await expect(panel).not.toContainText('検問 手持ち');
  await vpn.click();
  await expect(vpn).toHaveAttribute('aria-pressed', 'true');
  await expect(vpn).toContainText('VPN オン');

  // 開始の演出が終わってから、自分のコマから右へ3本つなぐ（VPN の線になる）
  await page.waitForTimeout(3_500);
  const row = await myRow(page);
  await trace(page, [[0, row], [1, row], [2, row], [3, row]]);
  await expect(page.locator('.vpn-line.draft')).toHaveCount(3);

  await page.locator('.phase-panel .end-turn').click();
  await expect(page.locator('.phase-panel.tone-route')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.vpn-line:not(.draft)')).toHaveCount(3);
  await trace(page, [[0, row], [1, row], [2, row], [3, row]]);
  await page.getByRole('button', { name: 'この道で決定' }).click();
  await expect(page.locator('.phase-panel.tone-execute')).toContainText('VPN で特急', { timeout: 10_000 });

  // 次のターンは使い切り
  await expect(page.locator('.phase-panel.tone-build')).toContainText('VPN 使用済み', { timeout: 30_000 });
  await expect(page.locator('.vpn-line')).toHaveCount(0);
  expect(errors).toEqual([]);
});
