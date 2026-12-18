import type { GameState, PlayerId } from '@delipake/core';
import { memo } from 'react';
import { playerStyle } from '../../theme';

export const PlayerList = memo(function PlayerList(props: {
  game: GameState;
  nameOf: (id: PlayerId) => string;
  me: PlayerId | null;
  disconnected: ReadonlySet<PlayerId>;
}) {
  const { game, nameOf, me, disconnected } = props;
  const statusText = { moving: '配送中', misdelivered: '誤配送で停止', delivered: '配送完了' } as const;
  return (
    <ul className="players">
      {game.players.map((id) => {
        const st = playerStyle(id);
        const packet = game.packets.find((p) => p.player === id)!;
        const order = game.turnOrder.indexOf(id);
        return (
          <li key={id} className={packet.status}>
            <span className="chip" style={{ background: st.color }}>{st.symbol}</span>
            <span className="pname">
              {nameOf(id)}
              {id === me && <span className="you">あなた</span>}
            </span>
            <span className="pstatus">
              {(game.savedAdds[id] ?? 0) > 0 && (
                <span className="saved" title="パスでためた、つなぐ回数">＋{game.savedAdds[id]}</span>
              )}
              {(game.savedCuts[id] ?? 0) > 0 && (
                <span className="saved" title="パスでためた、切る回数">✂{game.savedCuts[id]}</span>
              )}
              {disconnected.has(id) ? '切断中' : statusText[packet.status]}
            </span>
            <span className="porder">{order >= 0 ? `手番 ${order + 1}` : ''}</span>
          </li>
        );
      })}
    </ul>
  );
});
