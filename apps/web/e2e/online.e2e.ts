import { expect, test, type Page } from '@playwright/test';
import { ONLINE_PORT } from '../playwright.config';

/**
 * オンライン対戦を、本物のブラウザと本物のゲームサーバー（WebSocket）で確かめる。
 * ホストがルームを作り、ゲストが招待リンクで入り、ホストがCPUを足して始め、1ターン進める。
 */
const BASE = `http://localhost:${ONLINE_PORT}`;
// 2つのブラウザで試合を進めるので、ほかのテストと並んで動くと60秒を超えることがある
test.describe.configure({ timeout: 120_000 });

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
  await expect(host.locator('.vis-tag')).toHaveText('非公開のルーム');
  const code = (await host.locator('.room-code strong').textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{4}$/);

  // 招待リンクを開くと、コードが入った参加画面になる
  await open(guest, `/?room=${code}`);
  await guest.getByLabel('あなたの名前').fill('ゲスト');
  await guest.getByRole('button', { name: 'コードで参加' }).click();
  await expect(host.locator('.players.lobby')).toContainText('ゲスト');

  // CPUを足せるのはホストだけ
  await expect(guest.getByRole('button', { name: '＋ CPUを追加' })).toHaveCount(0);
  await host.getByRole('button', { name: '＋ CPUを追加' }).click();
  await expect(guest.locator('.players.lobby')).toContainText('ハコスケ');
  await expect(guest.locator('.players.lobby')).toContainText('CPU');

  await host.getByRole('button', { name: '対戦開始' }).click();
  for (const page of [host, guest]) {
    await expect(page.locator('.phase-panel.tone-build')).toContainText('ルート構築', { timeout: 15_000 });
    // 試合中はルームコードを出さず、右上の「退出」まで画面に収まる
    await expect(page.getByText(`#${code}`)).toHaveCount(0);
    await expect(page.getByRole('button', { name: '試合から退出' })).toBeInViewport({ ratio: 1 });
    // 待合室で下へスクロールしていても、試合は一番上（上部バー）から表示する
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  }

  // オンライン対戦の再読み込みは確認を出さずにすぐ読み込み直し、同じ試合へ戻る
  await Promise.all([guest.waitForEvent('load'), guest.getByRole('button', { name: '画面を再読み込み' }).click()]);
  await expect(guest.locator('.phase-panel.tone-build')).toContainText('ルート構築', { timeout: 15_000 });

  // 2人とも終えると、CPUを待たずに次へ進み、実行の後に2ターン目になる
  await Promise.all([playTurn(host), playTurn(guest)]);
  for (const page of [host, guest]) await expect(page.getByLabel('ターン 2/12')).toBeVisible({ timeout: 30_000 });

  expect(hostErrors).toEqual([]);
  expect(guestErrors).toEqual([]);
  await hostCtx.close();
  await guestCtx.close();
});

test('公開ルームを一覧から選んで入り、対戦中に退出するとCPUに代わる', async ({ browser }, testInfo) => {
  // phone と desktop が同じサーバーで同時に動くので、ホスト名で自分のルームを見分ける
  const hostName = `公開${testInfo.project.name}`.slice(0, 12);
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  const hostErrors = watchErrors(host);
  const guestErrors = watchErrors(guest);

  await open(host);
  await host.getByRole('button', { name: 'オンライン対戦' }).click();
  await host.getByLabel('あなたの名前').fill(hostName);
  await host.getByRole('radio', { name: '公開', exact: true }).click();
  await host.getByRole('button', { name: 'ルームを作る' }).click();
  await expect(host.locator('.vis-tag')).toHaveText('公開のルーム');

  // コードを知らなくても「公開ルームを探す」から入れる
  await open(guest);
  await guest.getByRole('button', { name: 'オンライン対戦' }).click();
  await guest.getByLabel('あなたの名前').fill('通りすがり');
  await guest.getByRole('button', { name: '公開ルームを探す' }).click();
  const row = guest.locator('.room-list li', { hasText: `${hostName}のルーム` });
  await expect(row).toContainText('1/4人');
  await row.getByRole('button', { name: '参加' }).click();
  await expect(host.locator('.players.lobby')).toContainText('通りすがり');

  await host.getByRole('button', { name: '対戦開始' }).click();
  await expect(guest.locator('.phase-panel.tone-build')).toBeVisible({ timeout: 15_000 });

  // 退出は確認してから。抜けた席はCPUが引き継ぎ、ホストの盤面にCPUの印が出る
  await guest.getByRole('button', { name: '試合から退出' }).click();
  await expect(guest.getByText('退出しますか？')).toBeVisible();
  await guest.getByRole('button', { name: '退出する' }).click();
  await expect(guest.getByRole('button', { name: '公開ルームを探す' })).toBeVisible();
  await expect(host.locator('.cpu-badge.offline')).toHaveCount(1);
  await expect(host.locator('.cpu-note')).toContainText('通りすがりが退出したので');

  // 残ったホストだけで進められる
  await playTurn(host);
  await expect(host.getByLabel('ターン 2/12')).toBeVisible({ timeout: 30_000 });

  expect(hostErrors).toEqual([]);
  expect(guestErrors).toEqual([]);
  await hostCtx.close();
  await guestCtx.close();
});
