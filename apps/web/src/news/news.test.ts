import { beforeEach, describe, expect, it } from 'vitest';
import { feedbackUrl, markNewsSeen, NEWS, newsFor, seenNews } from './news';

/** テストは Node で動くので、端末の保存先（localStorage）の代わりを置く */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe('お知らせ', () => {
  beforeEach(() => {
    globalThis.localStorage = memoryStorage();
  });

  it('id は重ならず、日付は YYYY-MM-DD で、新しいものが上', () => {
    expect(new Set(NEWS.map((n) => n.id)).size).toBe(NEWS.length);
    for (const n of NEWS) expect(n.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const dates = NEWS.map((n) => n.date);
    expect([...dates].sort().reverse()).toEqual(dates);
  });

  it('オンライン対戦のないサイトには、アカウントなどのお知らせを出さない', () => {
    expect(newsFor(true)).toHaveLength(NEWS.length);
    expect(newsFor(false).every((n) => !n.online)).toBe(true);
  });

  it('開いたお知らせを、見たことにして端末に残す', () => {
    expect(seenNews().size).toBe(0);
    markNewsSeen(NEWS.slice(0, 2));
    expect([...seenNews()]).toEqual(NEWS.slice(0, 2).map((n) => n.id));
  });

  it('フィードバックの送り先は Google フォームの URL だけを受け付ける（空ならボタンを出さない）', () => {
    expect(feedbackUrl('')).toBeNull();
    expect(feedbackUrl('https://forms.gle/abc123')).toBe('https://forms.gle/abc123');
    expect(feedbackUrl('https://docs.google.com/forms/d/e/xyz/viewform')).toBe('https://docs.google.com/forms/d/e/xyz/viewform');
    expect(feedbackUrl('http://forms.gle/abc123')).toBeNull();
    expect(feedbackUrl('https://example.com/forms/x')).toBeNull();
    expect(feedbackUrl('https://docs.google.com/spreadsheets/d/x')).toBeNull();
  });
});
