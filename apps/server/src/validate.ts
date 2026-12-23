import type { EdgePair, Point } from '@delipake/core';
import { MAX_NAME_LENGTH, type ClientMessage, type ClientRaceAction, type RoomVisibility } from '@delipake/protocol';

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
    case 'create': {
      if (typeof data.name !== 'string') return null;
      if (data.visibility === undefined) return { t: 'create', name: data.name };
      return isVisibility(data.visibility) ? { t: 'create', name: data.name, visibility: data.visibility } : null;
    }
    case 'listRooms':
      return { t: 'listRooms' };
    case 'setVisibility':
      return isVisibility(data.visibility) ? { t: 'setVisibility', visibility: data.visibility } : null;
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
    case 'addBot':
      return { t: 'addBot' };
    case 'setItem':
      return data.item === 'trap' || data.item === 'signature' || data.item === 'vpn' ? { t: 'setItem', item: data.item } : null;
    case 'removeBot':
      return typeof data.playerId === 'string' && data.playerId.length <= 8 ? { t: 'removeBot', playerId: data.playerId } : null;
    case 'leave':
      return { t: 'leave' };
    case 'auth':
      return typeof data.token === 'string' && data.token.length <= 128 ? { t: 'auth', token: data.token } : null;
    case 'action': {
      const action = parseAction(data.action);
      return action ? { t: 'action', action } : null;
    }
    default:
      return null;
  }
}

function parseAction(v: unknown): ClientRaceAction | null {
  if (!isObject(v)) return null;
  if (v.type === 'done') return { type: 'done' };
  if (v.type === 'route') {
    // 道の長さの上限は core が検証する。ここでは極端に長いものだけ弾く
    if (!Array.isArray(v.route) || v.route.length > MAX_ROUTE_POINTS) return null;
    const route: Point[] = [];
    for (const raw of v.route) {
      const p = parsePoint(raw);
      if (!p) return null;
      route.push(p);
    }
    return { type: 'route', route };
  }
  if (v.type !== 'build') return null;
  // つなぐ線は配列（ストックの上限は core が検証する）。知らない項目（以前の removes など）は無視する
  const adds = parsePairs(v.adds);
  if (!adds) return null;
  if (v.trap === undefined) return { type: 'build', adds };
  if (v.trap === null) return { type: 'build', adds, trap: null };
  const trap = parsePoint(v.trap);
  return trap ? { type: 'build', adds, trap } : null;
}

/** 1回の構築でつなげる線の数の上限（手持ちより十分大きい） */
const MAX_PAIRS = 64;
const MAX_ROUTE_POINTS = 64;

function parsePairs(v: unknown): EdgePair[] | null {
  if (!Array.isArray(v) || v.length > MAX_PAIRS) return null;
  const pairs: EdgePair[] = [];
  for (const raw of v) {
    const pair = parsePair(raw);
    if (!pair) return null;
    pairs.push(pair);
  }
  return pairs;
}

function parsePair(v: unknown): EdgePair | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const a = parsePoint(v[0]);
  const b = parsePoint(v[1]);
  return a && b ? [a, b] : null;
}

function parsePoint(v: unknown): Point | null {
  if (!isObject(v)) return null;
  const { x, y } = v;
  return Number.isInteger(x) && Number.isInteger(y) ? { x: x as number, y: y as number } : null;
}

function isVisibility(v: unknown): v is RoomVisibility {
  return v === 'public' || v === 'private';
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
