import type { GameState, PlayerId } from '@delipake/core';
import type { GameController } from '../../game/controller';
import { usedAny } from '../../game/draft';
import { playerStyle } from '../../theme';
import { PacketSprite } from '../PacketSprite';

function editHint(game: GameState): string {
  if (!usedAny(game)) return '点から隣の点へなぞると線をつなぎ、線をタップして「切る」で切ります（各1本まで。何もせずパスすると次はつなぐ＋1）。進む方向は下のスティックで';
  return '「手番終了」か時間切れで確定します。上の ↶ ↷ で戻す／進む';
}

export function TurnPanel({ ctl, nameOf }: { ctl: GameController; nameOf: (id: PlayerId) => string }) {
  if (ctl.execution) {
    return (
      <div className="turn" style={{ borderColor: '#334155' }}>
        <span>実行フェーズ：全員のパケットが {ctl.game.config.stepsPerExecution} マス進みます</span>
      </div>
    );
  }
  const st = playerStyle(ctl.active);
  const online = ctl.me !== null;
  const title = !ctl.active
    ? '待機中'
    : online
      ? ctl.active === ctl.me
        ? 'あなたの手番'
        : `${nameOf(ctl.active)} の手番`
      : `${nameOf(ctl.active)} の手番`;
  const hint = ctl.handover
    ? ctl.handover.skip
      ? 'まもなく手番が始まります。待機中もスティックで進む方向を選べます'
      : 'まもなく手番が始まります'
    : !ctl.canEdit
    ? '考え中…'
    : editHint(ctl.game);

  return (
    <div className={`turn ${ctl.canEdit && online ? 'my-turn' : ''}`} style={{ borderColor: st.color }}>
      <svg viewBox="-24 -24 48 48" className="turn-sprite">
        <PacketSprite tapeColor={st.color} pixel={3.5} />
      </svg>
      <div>
        <div className="turn-name" style={{ color: st.color }}>
          {st.symbol} {title}
        </div>
        <div className="hint">{hint}</div>
      </div>
    </div>
  );
}
