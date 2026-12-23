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

/** VPN の印（鍵）。絵文字だと端末で見た目が変わるので線で描く */
export function VpnIcon() {
  return (
    <svg className="vpn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
      <path d="M12 15v2.5" />
    </svg>
  );
}

/**
 * 試合の前に選ぶアイテム（検問・電子署名・VPN のどれか1つ）。CPU対戦の準備とオンラインの待合室で共通。
 * signatureNote は電子署名と VPN（回数が共通）の下に添える一言（残りの回数など）、signatureDisabled を渡すと2つは選べず、その理由を出す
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
      <legend>アイテム（どれか1つ）</legend>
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
        <button
          type="button"
          className={`item-option vpn-item ${value === 'vpn' ? 'chosen' : ''}`}
          aria-pressed={value === 'vpn'}
          disabled={sigOff && value !== 'vpn'}
          onClick={() => onChange('vpn')}
        >
          <span className="item-name">
            <VpnIcon /> VPN
          </span>
          <span className="item-desc">1回だけ、そのターンにつなぐ線と白い線が自分専用に（ほかの人もウイルスも通れず、検問も効かない）。検問は置けない</span>
          {(signatureDisabled ?? signatureNote) && <span className="item-note">{signatureDisabled ?? signatureNote}</span>}
        </button>
      </div>
    </fieldset>
  );
}
