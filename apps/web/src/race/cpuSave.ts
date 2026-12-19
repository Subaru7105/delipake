import type { PlayerId, Point, RaceFrame, RaceState } from '@delipake/core';

/**
 * CPU対戦の途中経過（この端末に保存）。うっかり再読み込みしたり、タブを閉じたりしても、
 * タイトルの「続きから」で同じ盤面から再開できる。
 * 盤面が変わるたび（構築 → ルート決定 → 実行の切り替わり）に保存し、試合が終わったら消す。
 * 描きかけの下書き（線・道）は保存しない（再開すると、そのフェーズの最初から）。
 */
const STORAGE_KEY = 'delipake.cpu.v1';
const VERSION = 1;

export interface CpuSave {
  readonly race: RaceState;
  /** 実行の演出の途中なら、その実行（再開すると最初から再生し直す） */
  readonly execution: {
    readonly base: RaceState;
    readonly next: RaceState;
    readonly frames: readonly RaceFrame[];
    readonly routes: readonly (readonly [PlayerId, readonly Point[]])[];
  } | null;
  readonly timerEnabled: boolean;
  readonly savedAt: number;
}

export function saveCpuGame(save: Omit<CpuSave, 'savedAt'>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: VERSION, ...save, savedAt: Date.now() }));
  } catch {
    // 保存できない環境（プライベートモードや容量不足）では、続きからは使えないだけ
  }
}

export function loadCpuGame(): CpuSave | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<CpuSave> & { v?: number };
    // 形が古い・壊れているものは使わない（ルールが変わって読めなくなった保存も含む）
    if (data.v !== VERSION || !isRace(data.race) || data.race.phase === 'finished') return null;
    if (data.execution && (!isRace(data.execution.base) || !isRace(data.execution.next) || !Array.isArray(data.execution.frames))) {
      return null;
    }
    return {
      race: data.race,
      execution: data.execution ?? null,
      timerEnabled: data.timerEnabled !== false,
      savedAt: typeof data.savedAt === 'number' ? data.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function clearCpuGame(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 消せなくても、次に保存するときに上書きされる
  }
}

function isRace(v: unknown): v is RaceState {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Partial<RaceState>;
  return (
    Array.isArray(r.players) &&
    Array.isArray(r.packets) &&
    Array.isArray(r.edges) &&
    typeof r.turn === 'number' &&
    typeof r.config === 'object' &&
    r.config !== null &&
    (r.phase === 'build' || r.phase === 'route' || r.phase === 'execute' || r.phase === 'finished')
  );
}
