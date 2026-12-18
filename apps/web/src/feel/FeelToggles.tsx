import { feelTap, setFeelSettings } from './feel';
import { useFeelSettings } from './useFeel';

/** 効果音・振動のオン／オフ。オンにしたときは試しに鳴らす */
export function FeelToggles() {
  const { sound, haptics } = useFeelSettings();
  return (
    <div className="feel-toggles" role="group" aria-label="効果音と振動">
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
