import type { Handover } from '../../game/controller';
import { playerStyle } from '../../theme';

/**
 * 交代の待機。画面は薄く覆われ（盤面は透けて見える）、画面上部のメッセージで何秒後に誰の番かを一目で示す。
 * スクロール位置に関係なく見えるよう、画面上部に固定する（スティックは隠さない）。
 */
export function HandoverCard({ handover, name }: { handover: Handover; name: string }) {
  const st = playerStyle(handover.player);
  const sec = Math.ceil(handover.remainingMs / 1000);
  return (
    <div className="handover" role="status" aria-live="polite">
      <div className="handover-card" style={{ borderColor: st.color }}>
        <div className="handover-row">
          <div className="handover-count" aria-label={`${sec}秒後`}>{sec}</div>
          <div className="handover-text">
            <div className="handover-lead">{handover.isMe ? '秒後に開始' : '秒後に交代'}</div>
            {handover.isMe ? (
              <div className="handover-title" style={{ color: st.color }}>
                次はあなたの番です
              </div>
            ) : (
              <div className="handover-title">
                次は{' '}
                <span style={{ color: st.color }}>
                  {st.symbol} {name}
                </span>{' '}
                さんの番です
              </div>
            )}
          </div>
          {handover.skip && (
            <button className="primary" onClick={handover.skip}>
              すぐ始める
            </button>
          )}
        </div>
        <div className="handover-bar">
          <div
            className="handover-fill"
            style={{ transform: `scaleX(${handover.remainingMs / handover.totalMs})`, background: st.color }}
          />
        </div>
      </div>
    </div>
  );
}
