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

test('初めて開くとチュートリアルから始まり、スキップしてゲームを開始できる', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'ようこそ！' })).toBeVisible();
  await page.getByRole('button', { name: 'スキップ' }).click();

  await page.getByRole('button', { name: 'CPUと対戦' }).click();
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
  await page.getByRole('checkbox', { name: /制限時間あり/ }).uncheck();
  await page.getByRole('button', { name: 'CPUと対戦' }).click();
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
  await page.getByRole('checkbox', { name: /制限時間あり/ }).uncheck();
  await page.getByRole('button', { name: 'CPUと対戦' }).click();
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
  await page.getByRole('button', { name: 'CPUと対戦' }).click();
  await expect(page.locator('.phase-panel')).toContainText('ルート構築');
  expect(errors).toEqual([]);
});

test('CPU対戦の途中で再読み込みしても、タイトルの「続きから」で同じターンに戻れる', async ({ page }) => {
  const errors = watchErrors(page);
  await skipTutorial(page);
  await page.goto('/');
  await page.getByRole('checkbox', { name: /制限時間あり/ }).uncheck();
  await page.getByRole('button', { name: 'CPUと対戦' }).click();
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
