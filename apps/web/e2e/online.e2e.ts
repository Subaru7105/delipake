import { expect, test, type Page } from '@playwright/test';
import { ONLINE_PORT } from '../playwright.config';

/**
 * オンライン対戦を、本物のブラウザと本物のゲームサーバー（WebSocket）で確かめる。
 * タイトルの「対戦する」ですぐ部屋ができ、ゲストが招待リンクで入り、ホストがCPUを足して始め、1ターン進める。
 * CPUだけで始めたときは、部屋を抜けて端末の中のCPU対戦になる。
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

/** タイトルのプロフィールで名前を変えて、タイトルへ戻る（アカウントは開いたときに自動で作られる） */
async function rename(page: Page, name: string) {
  await page.getByRole('button', { name: 'プロフィール' }).click();
  await page.getByLabel('名前', { exact: true }).fill(name);
  await page.getByRole('button', { name: '名前を変える' }).click();
  await expect(page.getByRole('status').filter({ hasText: '名前を変えました' })).toBeVisible();
  await page.getByRole('button', { name: 'とじる' }).click();
}

/** 構築で「準備OK」を押し、ルート決定で「ここで待つ」を押す */
async function playTurn(page: Page) {
  await page.locator('.phase-panel .end-turn').click();
  await expect(page.locator('.phase-panel.tone-route')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: /ここで待つ|この道で決定/ }).click();
}

test('「対戦する」で部屋ができ、招待リンクで入り、CPUを足して1ターン進める', async ({ browser }) => {
  const hostCtx = await browser.newContext();
  const guestCtx = await browser.newContext();
  const host = await hostCtx.newPage();
  const guest = await guestCtx.newPage();
  const hostErrors = watchErrors(host);
  const guestErrors = watchErrors(guest);

  await open(host);
  await rename(host, 'ホスト');
  await host.getByRole('button', { name: /^対戦する/ }).click();
  // 押すとすぐ非公開の部屋ができる
  await expect(host.locator('.vis-tag')).toHaveText('非公開のルーム');
  await expect(host.locator('.players.lobby')).toContainText('ホスト');
  const code = (await host.locator('.room-code strong').textContent())!.trim();
  expect(code).toMatch(/^[A-Z0-9]{4}$/);

  // 招待リンクを開くと、コードが入った参加画面になる
  await open(guest);
  await rename(guest, 'ゲスト');
  await guest.goto(`${BASE}/?room=${code}`);
  await guest.getByRole('button', { name: 'コードで参加' }).click();
  await expect(host.locator('.players.lobby')).toContainText('ゲスト');
  // アカウントで入った人には、レベルが付く
  await expect(host.locator('.players.lobby li', { hasText: 'ゲスト' }).locator('.level-tag')).toHaveText('Lv.1');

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
  await rename(host, hostName);
  await host.getByRole('button', { name: /^対戦する/ }).click();
  await expect(host.locator('.vis-tag')).toHaveText('非公開のルーム');
  await host.getByRole('button', { name: '公開にする' }).click();
  await expect(host.locator('.vis-tag')).toHaveText('公開のルーム');

  // コードを知らなくても「公開ルームを探す」から入れる
  await open(guest);
  await rename(guest, '通りすがり');
  await guest.getByRole('button', { name: 'ルームコードで参加' }).click();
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

test('タイトルからプロフィールを開き、引継ぎコードで別の端末へ名前とレベルを移せる', async ({ browser }) => {
  const oldCtx = await browser.newContext();
  const newCtx = await browser.newContext();
  const oldPage = await oldCtx.newPage();
  const newPage = await newCtx.newPage();
  const oldErrors = watchErrors(oldPage);
  const newErrors = watchErrors(newPage);

  // 初めて開くと、アカウントが自動でできて、タイトル右上に名前とレベルが出る
  await open(oldPage);
  await expect(oldPage.getByRole('button', { name: 'プロフィール' })).toContainText('Lv.1');
  await rename(oldPage, '引っ越し前');
  await expect(oldPage.getByRole('button', { name: 'プロフィール' })).toContainText('引っ越し前');

  await oldPage.getByRole('button', { name: 'プロフィール' }).click();
  await expect(oldPage.locator('.profile-id')).toHaveText(/^ユーザID \d{8}$/);
  const codeBox = oldPage.getByLabel('引継ぎコード');
  await expect(codeBox).toHaveText('••••-••••-••••');
  await oldPage.getByRole('button', { name: '表示' }).click();
  const transferCode = (await codeBox.textContent())!.trim();
  expect(transferCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  // 新しい端末で引継ぎコードを入れると、同じ名前になる
  await open(newPage);
  await newPage.getByRole('button', { name: 'プロフィール' }).click();
  await newPage.getByRole('button', { name: '別の端末から引き継ぐ' }).click();
  await newPage.getByLabel('前の端末の引継ぎコード').fill(transferCode.toLowerCase());
  await newPage.getByRole('button', { name: '引き継ぐ', exact: true }).click();
  await expect(newPage.locator('.profile-name')).toHaveText('引っ越し前');
  await newPage.getByRole('button', { name: '表示' }).click();
  await expect(newPage.getByLabel('引継ぎコード')).not.toHaveText(transferCode);

  // 前の端末は、開き直すと別の新しいアカウントになる（使えなくなった鍵は 401 で断られる）
  await oldPage.reload();
  const chip = oldPage.getByRole('button', { name: 'プロフィール' });
  await expect(chip).toContainText('Lv.1');
  await expect(chip).not.toContainText('引っ越し前');
  expect(oldErrors.filter((e) => !e.includes('401'))).toEqual([]);
  expect(newErrors).toEqual([]);
});

test('CPUだけで始めると、部屋を抜けて端末の中のCPU対戦になる（一時停止できる）', async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.getByRole('button', { name: /^対戦する/ }).click();
  await expect(page.locator('.room-code strong')).toHaveText(/^[A-Z0-9]{4}$/);
  // 空き席をまとめてCPUで埋める
  await page.getByRole('button', { name: '＋ 空き席をCPUで埋める' }).click();
  await expect(page.locator('.players.lobby .cpu-tag')).toHaveCount(3);
  // 外せるのは最後に足したCPUだけ
  await expect(page.getByRole('button', { name: /を外す$/ })).toHaveCount(1);
  // CPUだけなら、電子署名は回数なしで使える
  // アイテムは自分の枠をタップして開くモーダルで選ぶ
  await page.getByRole('button', { name: /^アイテムを選ぶ/ }).click();
  await expect(page.getByRole('dialog', { name: 'アイテムを選ぶ' }).getByRole('button', { name: /電子署名/ })).toContainText('CPUだけなら何回でも使える');
  await page.getByRole('button', { name: 'OK' }).click();
  await page.getByRole('button', { name: 'CPUと対戦開始' }).click();
  await expect(page.locator('.phase-panel.tone-build')).toBeVisible({ timeout: 15_000 });
  // 端末の中のCPU対戦なので、一時停止がある（オンライン対戦にはない）
  await expect(page.getByRole('button', { name: '一時停止' })).toBeVisible();
  await expect(page.getByRole('button', { name: '試合から退出' })).toHaveCount(0);
  expect(errors).toEqual([]);
});
