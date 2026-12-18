import { RACE_COURSE_IDS, RACE_COURSES, type RaceCourseId } from '@delipake/core';

/** コースの説明（選ぶときに出す） */
const COURSE_HINT: Record<RaceCourseId, string> = {
  normal: '5行。道がぶつかりやすく、せめぎ合いが多い',
  wide: '6行。まん中に抜け道が増え、よけて進みやすい',
};

export const courseLabel = (id: RaceCourseId): string => `${RACE_COURSES[id].name}（${RACE_COURSES[id].height}行）`;

/** コースの選択。onChange がなければ選ばれているコースを見せるだけ */
export function CourseSelect({ value, onChange }: { value: RaceCourseId; onChange?: (id: RaceCourseId) => void }) {
  if (!onChange) {
    return (
      <p className="course-current">
        コース：<strong>{courseLabel(value)}</strong>
        <small>{COURSE_HINT[value]}</small>
      </p>
    );
  }
  return (
    <div className="course-select">
      <span className="course-label">コース</span>
      <div className="segmented two" role="radiogroup" aria-label="コース">
        {RACE_COURSE_IDS.map((id) => (
          <button key={id} role="radio" aria-checked={id === value} className={id === value ? 'on' : ''} onClick={() => onChange(id)}>
            {courseLabel(id)}
          </button>
        ))}
      </div>
      <p className="hint">{COURSE_HINT[value]}</p>
    </div>
  );
}
