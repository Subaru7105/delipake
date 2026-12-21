/**
 * チュートリアルを見たかどうか（この端末に保存）。
 * 初めて開いたときはタイトル画面の前にチュートリアルを出し、最後まで見るかスキップしたら記録する。
 */
const STORAGE_KEY = 'delipake.tutorial.v1';

/** 保存できない環境（プライベートモードなど）では、開いている間だけ覚えておく */
let memory = false;

export function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'done' || memory;
  } catch {
    return memory;
  }
}

export function markTutorialSeen(): void {
  memory = true;
  try {
    localStorage.setItem(STORAGE_KEY, 'done');
  } catch {
    // 保存できなくても、この画面の間は memory で覚えている
  }
}

// ---------- タイトル左上のアイコン（チュートリアルの入口）と、その説明の吹き出し ----------

/** 「チュートリアルは、ここからいつでも見られます」の吹き出しを出すタイトル画面の回数（1回だと読まずに進んでしまうことがあるので2回） */
export const MOVED_HINT_VIEWS = 2;

/** タイトル画面を出した回数（この端末に保存。吹き出しの回数を数える）。まだ一度も出していなければ null */
const CORNER_KEY = 'delipake.tutorial-corner.v1';

export function tutorialCornerViews(storage: Pick<Storage, 'getItem'> | null = safeStorage()): number | null {
  try {
    const n = Number(storage?.getItem(CORNER_KEY) ?? NaN);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

/** タイトル画面を1回出したことを数え、今回が何回目かを返す */
export function countTutorialCornerView(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): number {
  const next = (tutorialCornerViews(storage) ?? 0) + 1;
  try {
    storage?.setItem(CORNER_KEY, String(next));
  } catch {
    // 保存できない環境では、毎回1回目として吹き出しを出す
  }
  return next;
}

function safeStorage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}
