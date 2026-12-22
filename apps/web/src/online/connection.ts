import type { PlayerId } from '@delipake/core';
import type { ClientMessage, ErrorCode, MatchReward, PublicRoomView, RoomView, ServerMessage } from '@delipake/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadAccountToken, refreshAccount, useAccount } from '../account/account';
import { WS_URL_OVERRIDE } from '../config';
import { RACE_ERROR_TEXT } from '../race/draft';

export interface OnlineSession {
  readonly code: string;
  readonly token: string;
  readonly playerId: PlayerId;
}

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting';

export interface ReceivedRoom {
  readonly view: RoomView;
  /** 受信時刻（残り時間・再生位置の基準） */
  readonly receivedAt: number;
}

// タブごとに別のプレイヤーとして参加できるよう sessionStorage を使う（リロードでは保持される）
const SESSION_KEY = 'delipake.session';
const NAME_KEY = 'delipake.name';

export function loadSession(): OnlineSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as OnlineSession) : null;
  } catch {
    return null;
  }
}

function saveSession(s: OnlineSession | null): void {
  if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else sessionStorage.removeItem(SESSION_KEY);
}

export const loadName = (): string => localStorage.getItem(NAME_KEY) ?? '';
export const saveName = (name: string): void => localStorage.setItem(NAME_KEY, name);

const ERROR_TEXT: Record<ErrorCode, string> = {
  bad_message: '通信エラーが発生しました',
  room_not_found: 'ルームが見つかりません。コードを確認してください',
  room_full: 'ルームが満員です',
  game_in_progress: 'このルームは対戦中です',
  invalid_name: '名前を1〜12文字で入力してください',
  session_expired: 'ルームとの接続が切れました。もう一度参加してください',
  room_expired: '試合をしないまま時間が過ぎたので、部屋を閉じました',
  not_in_room: 'ルームに参加していません',
  not_host: 'ホストだけが開始できます',
  not_enough_players: '2人以上で開始できます',
  cannot_start: '今は開始できません',
  action_rejected: 'その操作はできません',
  rate_limited: '操作が速すぎます。少し待ってからもう一度どうぞ',
  too_many_rooms: 'ルームを作れません。しばらく待ってからもう一度どうぞ',
  unauthorized: 'アカウントを確かめています。少し待ってからもう一度どうぞ',
};

function errorText(code: ErrorCode, detail?: string): string {
  if (code === 'action_rejected' && detail && detail in RACE_ERROR_TEXT) {
    return RACE_ERROR_TEXT[detail as keyof typeof RACE_ERROR_TEXT];
  }
  return ERROR_TEXT[code];
}

function wsUrl(): string {
  if (WS_URL_OVERRIDE) return WS_URL_OVERRIDE;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}/ws`;
}

/**
 * サーバーとの WebSocket 接続。切断時は自動で再接続し、保存済みのセッションで復帰する。
 */
export function useConnection() {
  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [session, setSession] = useState<OnlineSession | null>(loadSession);
  const [room, setRoom] = useState<ReceivedRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 試合をしないまま時間が過ぎて、ルームが閉じられた回数（変わったらタイトルへ戻す）
  const [expired, setExpired] = useState(0);
  /** 公開ルームの一覧（listRooms の返事。まだもらっていなければ null） */
  const [publicRooms, setPublicRooms] = useState<readonly PublicRoomView[] | null>(null);
  /** 直前の試合でもらった経験値（次の試合が始まったら消す） */
  const [reward, setReward] = useState<MatchReward | null>(null);
  const account = useAccount();
  const wsRef = useRef<WebSocket | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  const updateSession = useCallback((s: OnlineSession | null) => {
    saveSession(s);
    sessionRef.current = s;
    setSession(s);
  }, []);

  useEffect(() => {
    let disposed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const handle = (msg: ServerMessage) => {
      switch (msg.t) {
        case 'welcome':
          updateSession({ code: msg.code, token: msg.token, playerId: msg.playerId });
          setError(null);
          return;
        case 'room':
          setRoom({ view: msg.room, receivedAt: Date.now() });
          if (msg.room.game?.phase !== 'finished') setReward(null);
          return;
        case 'reward':
          setReward(msg.reward);
          // プロフィール（経験値・レベル）を読み直す
          refreshAccount();
          return;
        case 'rooms':
          setPublicRooms(msg.rooms);
          return;
        case 'left':
          updateSession(null);
          setRoom(null);
          return;
        case 'error':
          if (msg.code === 'unauthorized') {
            // 別の端末へ引き継がれた鍵：アカウントを作り直す（できたら、つなぎ直さずに名乗り直す）
            refreshAccount();
            return;
          }
          if (msg.code === 'session_expired' || msg.code === 'room_expired') {
            updateSession(null);
            setRoom(null);
          }
          if (msg.code === 'room_expired') setExpired((n) => n + 1);
          setError(errorText(msg.code, msg.detail));
          return;
      }
    };

    const open = () => {
      setStatus(retry === 0 ? 'connecting' : 'reconnecting');
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setStatus('open');
        // アカウントで名乗ってから、ルームへ戻る（同じ接続では送った順に処理される）
        const accountToken = loadAccountToken();
        if (accountToken) ws.send(JSON.stringify({ t: 'auth', token: accountToken } satisfies ClientMessage));
        const s = sessionRef.current;
        if (s) ws.send(JSON.stringify({ t: 'resume', code: s.code, token: s.token } satisfies ClientMessage));
      };
      ws.onmessage = (e) => {
        try {
          handle(JSON.parse(String(e.data)) as ServerMessage);
        } catch {
          // 壊れたメッセージは無視する
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        wsRef.current = null;
        setStatus('reconnecting');
        timer = setTimeout(open, Math.min(5000, 500 * 2 ** retry++));
      };
    };

    open();
    return () => {
      disposed = true;
      clearTimeout(timer);
      wsRef.current?.close();
    };
  }, [updateSession]);

  // アカウントの用意ができたら（つないだ後に作られた・引き継いだ場合も）、名乗り直す
  const accountId = account.status === 'ready' ? account.profile.userId : null;
  useEffect(() => {
    const token = loadAccountToken();
    const ws = wsRef.current;
    if (accountId && token && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'auth', token } satisfies ClientMessage));
  }, [accountId, status]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      setError(null);
    } else {
      setError('サーバーに接続中です。少し待ってからもう一度試してください');
    }
  }, []);

  const leave = useCallback(() => {
    send({ t: 'leave' });
    updateSession(null);
    setRoom(null);
  }, [send, updateSession]);

  // 一覧の取り直しは定期的に走るので、つながっていないときも黙って何もしない
  const listRooms = useCallback(() => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'listRooms' } satisfies ClientMessage));
  }, []);

  return { status, session, room, error, send, leave, publicRooms, listRooms, reward, expired };
}
