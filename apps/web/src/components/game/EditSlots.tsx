import { addLimit, type GameState, type PlayerId } from '@delipake/core';

/** 何もせずに手番を終えるボタンの文言。ためられるときは「＋1ためる」と添える */
export function passLabel(game: GameState, player: PlayerId): string {
  const saved = game.savedAdds[player] ?? 0;
  return saved < game.config.maxSavedAdds ? 'パス（＋1ためる）' : 'パス';
}

/**
 * この手番の編集の枠：つなぐ（1 + ためた数）・切る1本。下書きに入れたものは「予定」にする。
 * ためた分があるときは「つなぐ 1/3」のように本数を出す。
 */
export function EditSlots({ game, player }: { game: GameState; player: PlayerId }) {
  const { adds, remove } = game.turnEdits;
  const limit = addLimit(game, player);
  const addText =
    limit === 1 ? (adds.length ? '✓ つなぐ' : '＋ つなぐ') : `${adds.length >= limit ? '✓' : '＋'} つなぐ ${adds.length}/${limit}`;
  return (
    <div className="edit-slots" aria-label="この手番の編集">
      <span className={`${adds.length >= limit ? 'used' : ''} ${limit > 1 ? 'bonus' : ''}`}>{addText}</span>
      <span className={remove ? 'used' : ''}>{remove ? '✓ 切る' : '× 切る'}</span>
    </div>
  );
}
