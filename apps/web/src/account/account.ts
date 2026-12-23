import type { RaceItem } from '@delipake/core';
import type { AccountProfile, AccountSession, CpuBonus } from '@delipake/protocol';
import { useSyncExternalStore } from 'react';

/**
 * この端末のアカウント（オンライン対戦のサーバーにある）。登録なしで、初めて開いたときに自動で作る。
 * 端末には秘密の鍵（token）だけを保存し、プロフィールは /api/me から読む。
 * 別の端末へ引き継がれて鍵が使えなくなったら、新しいアカウントを作り直す。
 */

const TOKEN_KEY = 'delipake.account.v1';

export type AccountState =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly profile: AccountProfile }
  /** サーバーにつながらない（オンライン対戦もできない。名前を手で入れて遊ぶ） */
  | { readonly status: 'error' };

export function loadAccountToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function saveAccountToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // 保存できない環境では、開くたびに新しいアカウントになるだけ
  }
}

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

async function api<T>(path: string, init: RequestInit = {}, token: string | null = null): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, body.error ?? 'error');
  return body as T;
}

// ---------- 画面どうしで共有する状態（タイトル・プロフィール・オンライン対戦） ----------

let state: AccountState = { status: 'loading' };
let started = false;
const listeners = new Set<() => void>();

function set(next: AccountState): void {
  state = next;
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** 鍵があればプロフィールを読み、なければ（または使えなくなっていれば）新しく作る */
async function load(): Promise<void> {
  const token = loadAccountToken();
  try {
    if (token) {
      try {
        set({ status: 'ready', profile: await api<AccountProfile>('/api/me', {}, token) });
        return;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
        // 別の端末へ引き継がれた鍵：この端末では新しいアカウントで始める
      }
    }
    const created = await api<AccountSession>('/api/account', { method: 'POST' });
    saveAccountToken(created.token);
    set({ status: 'ready', profile: created.profile });
  } catch {
    set({ status: 'error' });
  }
}

/** アカウントの状態。初めて使ったときに読み込みを始める（enabled が false なら読み込まない。オンライン対戦のないサイト） */
export function useAccount(enabled = true): AccountState {
  if (enabled && !started) {
    started = true;
    void load();
  }
  return useSyncExternalStore(subscribe, () => state);
}

/** プロフィールを読み直す（試合で経験値をもらった後など） */
export function refreshAccount(): void {
  started = true;
  void load();
}

/** 名前を変える。うまくいかなければ理由を投げる */
export async function renameAccount(name: string): Promise<void> {
  const profile = await api<AccountProfile>('/api/me/name', { method: 'PUT', body: JSON.stringify({ name }) }, loadAccountToken());
  set({ status: 'ready', profile });
}

/**
 * CPU対戦を最後まで遊んだ経験値を受け取る（何回でも。前の受け取りからすぐだと gained が0で note が 'cpu_wait'）。
 * アカウントがない・つながらないときは null
 */
export async function claimCpuBonus(result?: { readonly item: RaceItem; readonly players: number; readonly rank: number }): Promise<CpuBonus | null> {
  const token = loadAccountToken();
  if (!token) return null;
  try {
    // 使ったアイテムと順位も送る（管理ページの、アイテムごとの集計）
    const bonus = await api<CpuBonus>('/api/me/cpu-bonus', { method: 'POST', ...(result ? { body: JSON.stringify(result) } : {}) }, token);
    if (state.status === 'ready') set({ status: 'ready', profile: { ...state.profile, xp: bonus.xp } });
    return bonus;
  } catch {
    return null;
  }
}

/** 引継ぎコードで、この端末へアカウントを移す（今のこの端末のアカウントからは離れる） */
export async function redeemTransferCode(code: string): Promise<void> {
  const moved = await api<AccountSession>('/api/transfer', { method: 'POST', body: JSON.stringify({ code }) });
  saveAccountToken(moved.token);
  set({ status: 'ready', profile: moved.profile });
}

/** 失敗の理由を、画面に出す文に */
export function accountErrorText(e: unknown): string {
  const code = e instanceof ApiError ? e.code : '';
  switch (code) {
    case 'invalid_name':
      return '名前を1〜12文字で入力してください';
    case 'transfer_not_found':
      return '引継ぎコードが見つかりません。もう一度確かめてください';
    case 'rate_limited':
      return '試す回数が多すぎます。しばらく待ってからもう一度どうぞ';
    default:
      return 'サーバーにつながりません。少し待ってからもう一度どうぞ';
  }
}
