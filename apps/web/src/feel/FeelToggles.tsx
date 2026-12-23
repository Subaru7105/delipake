import { feelTap, setFeelSettings } from './feel';
import { useFeelSettings } from './useFeel';

/** BGM・効果音・振動のオン／オフ。効果音・振動はオンにしたときに試しに鳴らす */
export function FeelToggles() {
  const { sound, haptics, music } = useFeelSettings();
  return (
    <div className="feel-toggles" role="group" aria-label="BGM・効果音・振動">
      <button className={`feel-music ${music ? 'on' : ''}`} aria-pressed={music} onClick={() => setFeelSettings({ music: !music })}>
        {music ? '🎵 BGM オン' : '🎵 BGM オフ'}
      </button>
      <button
        className={sound ? 'on' : ''}
        aria-pressed={sound}
        onClick={() => {
          setFeelSettings({ sound: !sound });
          if (!sound) feelTap();
        }}
      >
        {sound ? '🔊 効果音 オン' : '🔇 効果音 オフ'}
      </button>
      <button
        className={haptics ? 'on' : ''}
        aria-pressed={haptics}
        onClick={() => {
          setFeelSettings({ haptics: !haptics });
          if (!haptics) feelTap();
        }}
      >
        {haptics ? '📳 振動 オン' : '📴 振動 オフ'}
      </button>
    </div>
  );
}
