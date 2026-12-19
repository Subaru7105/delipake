import { expect, test, type Page } from '@playwright/test';
import { ONLINE_PORT } from '../playwright.config';

/**
 * オンライン対戦を、本物のブラウザと本物のゲームサーバー（WebSocket）で確かめる。
 * ホストがルームを作り、ゲストが招待リンクで入り、ホストがCPUを足して始め、1ターン進める。
 */
const BASE = `http://localhost:${ONLINE_PORT}`;

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  return errors;
}

async function open(page: Page, path = '/') {
  await page.addInitScript(() => localStorage.setItem('delipake.tutorial.v1', 'done'));
  await page.goto(BASE + path);
}

/** 構築で「準備OK」を押し、ルート決定で「ここで待つ」を押す */
async function playTurn(page: Page) {
  await page.locator('.phase-panel .end-turn').click();
  await expect(page.locator('.phase-panel.tone-route')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /ここで待つ|この道で決定/ }).click();
}

test('ルームを作り、招待リンクで入り、CPUを足して1ターン進める', async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  const hostErrors = watchErrors(host);
  const guestErrors = watchErrors(guest);

  await open(host);
  await host.getByRole('button', { name: 'オンライン対戦' }).click();
  await host.getByLabel('あなたの名前').fill('ホスト');
  await host.getByRole('button', { name: 'ルームを作る' }).click();
  const code = (await host.locator('.room-code strong').textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{4}$/);

  // 招待リンクを開くと、コードが入った参加画面になる
  await open(guest, `/?room=${code}`);
  await guest.getByLabel('あなたの名前').fill('ゲスト');
  await guest.getByRole('button', { name: '参加' }).click();
  await expect(host.locator('.players.lobby')).toContainText('ゲスト');

  // CPUを足せるのはホストだけ
  await expect(guest.getByRole('button', { name: '＋ CPUを追加' })).toHaveCount(0);
  await host.getByRole('button', { name: '＋ CPUを追加' }).click();
  await expect(guest.locator('.players.lobby')).toContainText('ハコスケ');
  await expect(guest.locator('.players.lobby')).toContainText('CPU');

  await host.getByRole('button', { name: '対戦開始' }).click();
  for (const page of [host, guest]) {
    await expect(page.locator('.phase-panel.tone-build')).toContainText('ルート構築', { timeout: 15_000 });
    await expect(page.locator('.room-badge')).toHaveText(`#${code}`);
  }

  // 2人とも終えると、CPUを待たずに次へ進み、実行の後に2ターン目になる
  await Promise.all([playTurn(host), playTurn(guest)]);
  for (const page of [host, guest]) await expect(page.getByLabel('ターン 2/12')).toBeVisible({ timeout: 30_000 });

  expect(hostErrors).toEqual([]);
  expect(guestErrors).toEqual([]);
  await hostCtx.close();
  await guestCtx.close();
});
