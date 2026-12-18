import { DIRS, type Dir, type Point } from '@delipake/core';
import { MAX_NAME_LENGTH, type ClientEditAction, type ClientMessage } from '@delipake/protocol';

/** 受信した JSON 文字列をクライアントメッセージとして検証する。不正なら null。 */
export function parseClientMessage(raw: string): ClientMessage | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || typeof data.t !== 'string') return null;

  switch (data.t) {
    case 'create':
      return typeof data.name === 'string' ? { t: 'create', name: data.name } : null;
    case 'join':
      return typeof data.name === 'string' && typeof data.code === 'string'
        ? { t: 'join', name: data.name, code: data.code }
        : null;
    case 'resume':
      return typeof data.code === 'string' && typeof data.token === 'string'
        ? { t: 'resume', code: data.code, token: data.token }
        : null;
    case 'start':
      return { t: 'start' };
    case 'leave':
      return { t: 'leave' };
    case 'ready':
      return { t: 'ready' };
    case 'action': {
      const action = parseAction(data.action);
      return action ? { t: 'action', action } : null;
    }
    default:
      return null;
  }
}

function parseAction(v: unknown): ClientEditAction | null {
  if (!isObject(v)) return null;
  if (v.type === 'pass') return { type: 'pass' };
  if (v.type === 'aim') return DIRS.includes(v.dir as Dir) ? { type: 'aim', dir: v.dir as Dir } : null;
  if (v.type !== 'add' && v.type !== 'remove') return null;
  const a = parsePoint(v.a);
  const b = parsePoint(v.b);
  return a && b ? { type: v.type, a, b } : null;
}

function parsePoint(v: unknown): Point | null {
  if (!isObject(v)) return null;
  const { x, y } = v;
  return Number.isInteger(x) && Number.isInteger(y) ? { x: x as number, y: y as number } : null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 表示名を正規化する。空や長すぎる名前は null。 */
export function normalizeName(name: string): string | null {
  // 制御文字を除き、空白を詰める
  const cleaned = name.replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim();
  if (cleaned.length === 0 || [...cleaned].length > MAX_NAME_LENGTH) return null;
  return cleaned;
}

export function normalizeCode(code: string): string {
  return code.trim().toUpperCase();
}
