/**
 * 送りすぎ・作りすぎを抑える仕組み。時計は差し替えられる（テスト用）。
 */

/** 一定の速さでたまる回数券（トークンバケツ）。たまっている分だけ受け付け、短い連打は capacity まで許す */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly capacity: number,
    private readonly perSec: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = capacity;
    this.last = now();
  }

  /** 1回分を使う。足りなければ false */
  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((t - this.last) * this.perSec) / 1000);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** 相手（IP アドレスなど）ごとに、直近 windowMs の回数を max までに抑える */
export class WindowLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** 1回分を数える。上限に達していれば数えずに false */
  take(key: string): boolean {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((at) => t - at < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(t);
    this.hits.set(key, recent);
    if (this.hits.size > SWEEP_AT) this.sweep(t);
    return true;
  }

  /** 期限の切れた相手を忘れる（覚えている相手が増え続けないように） */
  private sweep(t: number): void {
    for (const [key, list] of this.hits) if (list.every((at) => t - at >= this.windowMs)) this.hits.delete(key);
  }
}

const SWEEP_AT = 1_000;
