import type { RaceItem } from '@delipake/core';
import { MAX_PLAYERS } from '@delipake/protocol';

/**
 * 前回の対戦の準備（CPUの数・制限時間・自分のアイテム）。次は同じ状態から始める。
 * オフラインの準備画面と、オンラインの待合室でCPUだけと始めるとき（制限時間・アイテム）で共通
 */
export interface CpuSetup {
  readonly bots: number;
  readonly timer: boolean;
  /** 自分のアイテム（CPUだけの対戦では電子署名・VPN を何回でも選べる） */
  readonly item: RaceItem;
}

const CPU_SETUP_KEY = 'delipake.cpuSetup.v1';

export function loadCpuSetup(): CpuSetup {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(CPU_SETUP_KEY) ?? 'null');
    if (v && typeof v === 'object') {
      const { bots, timer, item } = v as Record<string, unknown>;
      if (Number.isInteger(bots) && typeof timer === 'boolean') {
        return { bots: Math.min(MAX_PLAYERS - 1, Math.max(0, bots as number)), timer, item: item === 'signature' || item === 'vpn' ? item : 'trap' };
      }
    }
  } catch {
    // 壊れた値や使えないストレージは、初期値で始める
  }
  return { bots: 0, timer: true, item: 'trap' };
}

export function saveCpuSetup(setup: CpuSetup): void {
  try {
    localStorage.setItem(CPU_SETUP_KEY, JSON.stringify(setup));
  } catch {
    // 保存できなくても遊べる
  }
}
