// 과일 그리기 modes: four levels of the drawing contest, and FREE (no word, no clock, no score).

export type DrawMode = 'newbie' | 'mid' | 'pro' | 'expert' | 'free';

type Prompt = [string, string];

const EASY: Prompt[] = [
  ['🍎', '사과'],
  ['🍊', '귤'],
  ['🍒', '체리'],
  ['🍋', '레몬'],
  ['🍑', '복숭아'],
  ['🍉', '수박'],
  ['🍐', '배'],
  ['🍌', '바나나'],
];
const MORE: Prompt[] = [
  ['🍓', '딸기'],
  ['🍇', '포도'],
  ['🍍', '파인애플'],
  ['🥝', '키위'],
  ['🥭', '망고'],
  ['🫐', '블루베리'],
  ['🥥', '코코넛'],
  ['🍈', '멜론'],
];
const HARD: Prompt[] = [
  ['🍅', '토마토'],
  ['🥑', '아보카도'],
  ['🍏', '청사과'],
];

export interface ModeMeta {
  id: DrawMode;
  label: string;
  /** Drawing time per turn (0 = no clock) */
  seconds: number;
  /** When the fruit's picture shows: the whole time, only before drawing, or never */
  show: 'always' | 'intro' | 'never';
  pool: Prompt[];
  /** Under the label in the picker */
  sub: string;
  /** One line under the picker */
  desc: string;
}

export const MODES: Record<DrawMode, ModeMeta> = {
  newbie: { id: 'newbie', label: '뉴비', seconds: 60, show: 'always', pool: EASY, sub: '60초', desc: '60초 · 정답 그림을 보면서 · 쉬운 과일만' },
  mid: { id: 'mid', label: '중수', seconds: 40, show: 'always', pool: [...EASY, ...MORE], sub: '40초', desc: '40초 · 정답 그림을 보면서 · 모든 과일' },
  pro: { id: 'pro', label: '고수', seconds: 30, show: 'intro', pool: [...EASY, ...MORE], sub: '30초', desc: '30초 · 정답 그림은 그리기 전에만 · 모든 과일' },
  expert: { id: 'expert', label: '전문가', seconds: 20, show: 'never', pool: [...EASY, ...MORE, ...HARD], sub: '20초', desc: '20초 · 그림 없이 이름만 · 어려운 과일까지' },
  free: { id: 'free', label: 'FREE', seconds: 0, show: 'never', pool: [], sub: '자유', desc: '시간 · 점수 없이 마음대로 · 배경과 그라데이션까지' },
};

export const MODE_ORDER: DrawMode[] = ['newbie', 'mid', 'pro', 'expert', 'free'];
export const ALL_PROMPTS: Prompt[] = [...EASY, ...MORE, ...HARD];
