import type { RaceItem } from '@delipake/core';

/**
 * 電子署名のペン先の印（盤面のマークと同じ形）。文字の「✒」は端末によって形が崩れるので線で描く。
 * 色は文字の色（currentColor）
 */
export function SignatureIcon({ className = 'signature-glyph' }: { className?: string }) {
  return (
    <svg className={className} viewBox="-8 -8 16 16" aria-hidden="true">
      <g transform="rotate(45)">
        <path d="M0 -7 L5 0 L0 7 L-5 0 Z" fill="currentColor" />
        <path d="M0 0 L0 7" stroke="var(--sig-cut, #0b0f1a)" strokeWidth={1.5} />
        <circle r={1.5} fill="var(--sig-cut, #0b0f1a)" />
      </g>
    </svg>
  );
}

/**
 * 待合室・CPU対戦の準備で、自分の枠をタップしたときに開くアイテム選び。選ぶとすぐ反映し、「OK」か外側のタップで閉じる
 */
export function ItemModal(props: {
  value: RaceItem;
  onChange: (item: RaceItem) => void;
  signatureNote?: string | undefined;
  signatureDisabled?: string | undefined;
  onClose: () => void;
}) {
  return (
    <div className="pause-overlay" role="dialog" aria-modal="true" aria-label="アイテムを選ぶ" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="pause-card item-modal">
        <div className="pause-title">アイテムを選ぶ</div>
        <ItemPicker value={props.value} onChange={props.onChange} signatureNote={props.signatureNote} signatureDisabled={props.signatureDisabled} />
        <button className="primary" onClick={props.onClose} autoFocus>
          OK
        </button>
      </div>
    </div>
  );
}

/**
 * 試合の前に選ぶアイテム（検問か電子署名のどちらか1つ）。CPU対戦の準備とオンラインの待合室で共通。
 * signatureNote は電子署名の下に添える一言（残りの回数など）、signatureDisabled を渡すと電子署名は選べず、その理由を出す
 */
export function ItemPicker({ value, onChange, signatureNote, signatureDisabled, disabled = false }: {
  value: RaceItem;
  onChange: (item: RaceItem) => void;
  signatureNote?: string | undefined;
  signatureDisabled?: string | undefined;
  /** 選び直せない（試合中など） */
  disabled?: boolean;
}) {
  const sigOff = disabled || !!signatureDisabled;
  return (
    <fieldset className="item-picker">
      <legend>アイテム（どちらか1つ）</legend>
      <div className="item-options">
        <button
          type="button"
          className={`item-option trap-item ${value === 'trap' ? 'chosen' : ''}`}
          aria-pressed={value === 'trap'}
          disabled={disabled}
          onClick={() => onChange('trap')}
        >
          <span className="item-name">🛡 検問</span>
          <span className="item-desc">毎ターン1つ置いて、ほかの人を足止め</span>
        </button>
        <button
          type="button"
          className={`item-option signature-item ${value === 'signature' ? 'chosen' : ''}`}
          aria-pressed={value === 'signature'}
          disabled={sigOff && value !== 'signature'}
          onClick={() => onChange('signature')}
        >
          <span className="item-name">
            <SignatureIcon /> 電子署名
          </span>
          <span className="item-desc">検問を1回だけ素通り（そのターンは道が1歩短い）。検問は置けない</span>
          {(signatureDisabled ?? signatureNote) && <span className="item-note">{signatureDisabled ?? signatureNote}</span>}
        </button>
      </div>
    </fieldset>
  );
}
