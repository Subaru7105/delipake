import { useEffect, useState, type ReactNode } from 'react';

/** 1回目に押してから、2回目を受け付ける時間 */
export const CONFIRM_ARM_MS = 3000;

/**
 * 押し間違いを防ぐ2回押しのボタン。
 * 1回目で「もう一度押して◯◯」に変わり（下の帯が減っていく）、CONFIRM_ARM_MS 以内にもう一度押すと onConfirm を呼ぶ。
 * 時間が過ぎるか、押せなくなったら元に戻る。
 */
export function ConfirmButton(props: {
  label: ReactNode;
  armedLabel: ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const { label, armedLabel, onConfirm, disabled = false, className = '' } = props;
  const [armed, setArmed] = useState(false);

  // 時間が過ぎたら元に戻す
  useEffect(() => {
    if (!armed) return;
    const t = window.setTimeout(() => setArmed(false), CONFIRM_ARM_MS);
    return () => window.clearTimeout(t);
  }, [armed]);
  // 押せなくなったら（待機中など）元に戻す
  useEffect(() => {
    if (disabled) setArmed(false);
  }, [disabled]);

  return (
    <button
      type="button"
      className={`${className} confirm-btn ${armed ? 'armed' : ''}`}
      disabled={disabled}
      onClick={() => {
        if (!armed) {
          setArmed(true);
          return;
        }
        setArmed(false);
        onConfirm();
      }}
    >
      <span className="confirm-label">{armed ? armedLabel : label}</span>
      {armed && <span className="confirm-bar" style={{ animationDuration: `${CONFIRM_ARM_MS}ms` }} aria-hidden />}
    </button>
  );
}
