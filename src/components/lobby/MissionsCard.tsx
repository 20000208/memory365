import React from 'react';
import { Check, Play } from 'lucide-react';
import { GameType } from '../../types';
import { GAMES, TONE } from '../../constants';
import { DailyState, missionProgressLabel, missionsFor } from '../../utils/missions';
import { XP } from '../../utils/progress';
import { formatNumber, untilMidnight } from '../../utils/format';
import { Meter } from '../ui/Meter';
import { Emoji } from '../ui/Emoji';

/** Coins a stamp adds to the round that earns it (coinsFor in shop.ts) */
const STAMP_COINS = 50;

interface Props {
  daily: DailyState;
  streak: number;
  /** Stamps collected so far (statistics.missionStamps) */
  stamps: number;
  onPlay: (game: GameType) => void;
}

export const MissionsCard: React.FC<Props> = ({ daily, streak, stamps, onPlay }) => {
  const missions = missionsFor(daily.date);
  const doneCount = missions.filter((m) => (daily.progress[m.id] || 0) >= m.target).length;

  return (
    <section className="panel flex flex-col p-5 sm:p-6" aria-labelledby="missions-title">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line pb-3">
        <h2 id="missions-title" className="font-display text-xl">
          오늘의 미션{' '}
          <span className="tabular-nums text-ink-3" aria-label={`${missions.length}개 중 ${doneCount}개 완료`}>
            {doneCount}/{missions.length}
          </span>
        </h2>
        <p className="text-xs text-ink-3">
          {untilMidnight()} 뒤 새 미션
          {streak > 0 && <span className="font-bold text-berry-ink"> · {streak}일 연속</span>}
        </p>
      </header>

      <ul className="divide-y divide-line">
        {missions.map((m) => {
          const value = daily.progress[m.id] || 0;
          const done = value >= m.target;
          const meta = m.game ? GAMES[m.game] : null;
          const tone = TONE[meta?.tone ?? 'grape'];
          return (
            <li key={m.id} className="flex items-center gap-3 py-3">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg text-lg ${done ? 'bg-melon-soft' : tone.soft}`} aria-hidden="true">
                {done ? <Check className="h-5 w-5 text-melon-ink" strokeWidth={3} /> : <Emoji e={m.icon} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline justify-between gap-2 text-sm font-bold">
                  <span className={`truncate ${done ? 'text-ink-3 line-through' : ''}`}>{m.text}</span>
                  <span className="shrink-0 text-xs font-semibold tabular-nums text-ink-3">{done ? '완료' : missionProgressLabel(m, value)}</span>
                </p>
                <Meter className="mt-1.5 h-1.5" value={value} max={m.target} label={m.text} tone={done ? 'melon' : (meta?.tone ?? 'grape')} />
              </div>
              {/* Same width with or without the ▶, so done rows line up with the rest */}
              {!done && m.game ? (
                <button type="button" className="btn btn-sm btn-icon shrink-0" onClick={() => onPlay(m.game!)} aria-label={`${meta?.name} 하러 가기`}>
                  <Play className="h-4 w-4 fill-current" />
                </button>
              ) : (
                <span className="w-9 shrink-0" aria-hidden="true" />
              )}
            </li>
          );
        })}
      </ul>

      {/* What a full day pays, and the stamps so far */}
      <div className="mt-auto flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-t border-line pt-3 text-sm">
        {daily.stamped ? (
          <p className="font-bold text-melon-ink">오늘의 도장을 받았어요</p>
        ) : (
          <p className="text-ink-2">
            모두 깨면 도장{' '}
            <b className="whitespace-nowrap text-ink">
              +{XP.stamp} XP · +{STAMP_COINS}코인
            </b>
          </p>
        )}
        <p className="text-xs text-ink-3">모은 도장 {formatNumber(stamps)}개</p>
      </div>
    </section>
  );
};
