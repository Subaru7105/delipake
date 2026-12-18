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
