import { useEffect, useRef, useState, type ReactNode } from 'react';

/** 押してから実際に確定するまでの時間（この間にもう一度押すと取り消せる） */
export const CONFIRM_DELAY_MS = 3000;

/**
 * 押し間違いを取り消せるボタン。
 * 押すと「キャンセル（あと◯秒）」に変わり（下の帯が減っていく）、CONFIRM_DELAY_MS たつとそのまま onConfirm を呼ぶ。
 * それまでにもう一度押すと取り消して元に戻る。押せなくなったときも取り消す。
 */
export function ConfirmButton(props: {
  label: ReactNode;
  /** 確定待ちの間の表示。secondsLeft は確定までの残り秒（切り上げ） */
  pendingLabel: (secondsLeft: number) => ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const { label, pendingLabel, onConfirm, disabled = false, className = '' } = props;
  const [deadline, setDeadline] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const confirmRef = useRef(onConfirm);
  confirmRef.current = onConfirm;

  // 確定待ち：時間がきたら確定する。残り秒の表示も更新する
  useEffect(() => {
    if (deadline === null) return;
    const done = window.setTimeout(() => {
      setDeadline(null);
      confirmRef.current();
    }, Math.max(0, deadline - Date.now()));
    const tick = window.setInterval(() => setNow(Date.now()), 200);
    return () => {
      window.clearTimeout(done);
      window.clearInterval(tick);
    };
  }, [deadline]);
  // 押せなくなったら（待機中・フェーズの終わりなど）取り消す
  useEffect(() => {
    if (disabled) setDeadline(null);
  }, [disabled]);

  const pending = deadline !== null;
  const secondsLeft = pending ? Math.max(1, Math.ceil((deadline - Math.max(now, deadline - CONFIRM_DELAY_MS)) / 1000)) : 0;

  return (
    <button
      type="button"
      className={`${className} confirm-btn ${pending ? 'armed' : ''}`}
      disabled={disabled}
      aria-live="polite"
      onClick={() => {
        if (pending) {
          setDeadline(null);
          return;
        }
        const t = Date.now();
        setNow(t);
        setDeadline(t + CONFIRM_DELAY_MS);
      }}
    >
      <span className="confirm-label">{pending ? pendingLabel(secondsLeft) : label}</span>
      {pending && <span className="confirm-bar" style={{ animationDuration: `${CONFIRM_DELAY_MS}ms` }} aria-hidden />}
    </button>
  );
}
