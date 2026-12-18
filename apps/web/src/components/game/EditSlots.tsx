import { addLimit, cutLimit, type GameState, type PlayerId } from '@delipake/core';

/** 何もせずに手番を終えるボタンの文言。つなぐ・切るのどちらかをまだためられるときは「＋1ためる」と添える */
export function passLabel(game: GameState, player: PlayerId): string {
  const canSave =
    (game.savedAdds[player] ?? 0) < game.config.maxSavedAdds || (game.savedCuts[player] ?? 0) < game.config.maxSavedCuts;
  return canSave ? 'パス（＋1ためる）' : 'パス';
}

/** 枠1つの文言：本数が1なら「✓ つなぐ」、ためた分があれば「＋ つなぐ 1/3」 */
function slotText(label: string, mark: string, used: number, limit: number): string {
  if (limit === 1) return `${used ? '✓' : mark} ${label}`;
  return `${used >= limit ? '✓' : mark} ${label} ${used}/${limit}`;
}

/**
 * この手番の編集の枠：つなぐ・切る（それぞれ 1 + ためた数）。下書きに入れたものは「予定」にする。
 * ためた分があるときは「つなぐ 1/3」のように本数を出す。
 */
export function EditSlots({ game, player }: { game: GameState; player: PlayerId }) {
  const { adds, removes } = game.turnEdits;
  const addMax = addLimit(game, player);
  const cutMax = cutLimit(game, player);
  return (
    <div className="edit-slots" aria-label="この手番の編集">
      <span className={`${adds.length >= addMax ? 'used' : ''} ${addMax > 1 ? 'bonus' : ''}`}>
        {slotText('つなぐ', '＋', adds.length, addMax)}
      </span>
      <span className={`${removes.length >= cutMax ? 'used' : ''} ${cutMax > 1 ? 'bonus' : ''}`}>
        {slotText('切る', '×', removes.length, cutMax)}
      </span>
    </div>
  );
}
