import { describe, expect, it } from 'vitest';
import { countTutorialCornerView, MOVED_HINT_VIEWS, tutorialCornerViews } from './tutorial';

const memory = () => {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
};

describe('チュートリアルの入口の吹き出し', () => {
  it('まだ一度もタイトル画面を出していなければ null。出すたびに数え、吹き出しは2回目まで', () => {
    const s = memory();
    expect(tutorialCornerViews(s)).toBeNull();
    const views = [countTutorialCornerView(s), countTutorialCornerView(s), countTutorialCornerView(s)];
    expect(views).toEqual([1, 2, 3]);
    expect(views.map((v) => v <= MOVED_HINT_VIEWS)).toEqual([true, true, false]);
    expect(tutorialCornerViews(s)).toBe(3);
  });

  it('壊れた値は、まだ出していないことにする', () => {
    const s = memory();
    s.setItem('delipake.tutorial-corner.v1', 'abc');
    expect(tutorialCornerViews(s)).toBeNull();
  });
});
