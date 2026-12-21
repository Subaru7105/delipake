import { describe, expect, it, vi } from 'vitest';
import { installErrorReporting, MAX_REPORTS, shouldReport, toReport, type ClientErrorReport } from './report';

describe('画面のエラーの報告', () => {
  it('拡張機能や直しようのないエラーは送らない', () => {
    expect(shouldReport('TypeError: x is undefined', 'at draw (/assets/index.js:1:2)')).toBe(true);
    expect(shouldReport('Script error.')).toBe(false);
    expect(shouldReport('ResizeObserver loop completed with undelivered notifications.')).toBe(false);
    expect(shouldReport('TypeError: Failed to fetch')).toBe(true);
    expect(shouldReport('Failed to fetch')).toBe(false);
    expect(shouldReport('Error: x', 'at y (chrome-extension://abc/content.js:1:1)')).toBe(false);
    expect(shouldReport('  ')).toBe(false);
    // iPhone の Brave が差し込むウォレットの処理
    expect(shouldReport("TypeError: undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')", 'global code@https://delipake.fly.dev/:1:16')).toBe(false);
  });

  it('送る中身は文言・スタック・場所（クエリなし）・ブラウザ・版だけ', () => {
    const r = toReport(new TypeError('x is undefined'), 'fallback', 'v1', { pathname: '/' }, 'iPhone');
    expect(r).toMatchObject({ message: 'TypeError: x is undefined', path: '/', ua: 'iPhone', version: 'v1' });
    expect(Object.keys(r).sort()).toEqual(['message', 'path', 'stack', 'ua', 'version']);
    expect(toReport('just text', 'fallback', 'v1', { pathname: '/' }, 'ua').message).toBe('just text');
    expect(toReport({ weird: 1 }, 'Unhandled promise rejection', 'v1', { pathname: '/' }, 'ua').message).toBe('Unhandled promise rejection');
  });

  it('同じエラーは1回だけ、1回の表示で5件まで送る', () => {
    const listeners = new Map<string, (e: Event) => void>();
    const target = { addEventListener: (type: string, fn: (e: Event) => void) => listeners.set(type, fn) } as unknown as Window;
    const sent: ClientErrorReport[] = [];
    vi.stubGlobal('location', { pathname: '/' });
    vi.stubGlobal('navigator', { userAgent: 'test' });
    installErrorReporting('v1', (r) => sent.push(r), target);
    const rejection = (reason: unknown) => listeners.get('unhandledrejection')!({ reason } as unknown as Event);
    // 同じ所で投げられたもの（スタックの1行目が同じ）
    const same = () => new Error('same');
    rejection(same());
    rejection(same());
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 10; i++) rejection(`other ${i}`);
    expect(sent).toHaveLength(MAX_REPORTS);
    vi.unstubAllGlobals();
  });
});
