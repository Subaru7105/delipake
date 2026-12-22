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
  await expect(page.locator('.players.lobby .cpu-tag')).toHaveCount(2);
  await expect(start).toBeEnabled();
  // 外せるのは最後に足したCPUだけ
  await expect(page.getByRole('button', { name: /を外す$/ })).toHaveCount(1);
  await page.getByRole('button', { name: /を外す$/ }).click();
  await expect(page.locator('.players.lobby .cpu-tag')).toHaveCount(1);

  await page.getByRole('button', { name: '← タイトルへ' }).click();
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await expect(page.locator('.players.lobby .cpu-tag')).toHaveCount(1);
  await start.click();
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible();
  expect(errors).toEqual([]);
});

test('CPU対戦の準備でアイテムに電子署名を選ぶと、構築で検問の代わりに署名の残りが出て、検問は置けない', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();
  const signature = page.getByRole('button', { name: /電子署名/ });
  await expect(signature).toHaveAttribute('aria-pressed', 'false');
  await signature.click();
  await expect(signature).toHaveAttribute('aria-pressed', 'true');
  // 自分の席に札が付く
  await expect(page.locator('.players.lobby li').first().locator('.item-tag')).toBeVisible();
  await page.getByRole('button', { name: '＋ CPUを追加' }).click();
  await page.getByRole('button', { name: '対戦開始' }).click();

  const panel = page.locator('.phase-panel.tone-build');
  await expect(panel).toContainText('電子署名 あり');
  await expect(panel).not.toContainText('検問 手持ち');
  // 次回も同じアイテムから始まる
  await page.goto('/');
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await expect(page.getByRole('button', { name: /電子署名/ })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});
