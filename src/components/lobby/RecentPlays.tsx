import React from 'react';
import { RotateCcw } from 'lucide-react';
import { GameType, HistoryEntry } from '../../types';
import { GAMES, TONE } from '../../constants';
import { formatNumber, formatTime, relativeTime } from '../../utils/format';
import { Emoji } from '../ui/Emoji';

const SHOWN = 5;

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export const RecentPlays: React.FC<{ history: HistoryEntry[]; onOpenRecords: () => void; onPlay: (game: GameType) => void }> = ({
  history,
  onOpenRecords,
  onPlay,
}) => {
  const now = Date.now();
  const today = history.filter((h) => sameDay(h.at, now));
  const todaySeconds = today.reduce((n, h) => n + h.seconds, 0);
  const todayBests = today.filter((h) => h.best).length;
  return (
    <section className="panel flex flex-col p-5 sm:p-6" aria-labelledby="recent-title">
      <header className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <h2 id="recent-title" className="font-display text-xl">
          최근 플레이
        </h2>
        <button type="button" className="btn btn-ghost btn-sm -mr-2 text-ink-2" onClick={onOpenRecords}>
          전체 기록
        </button>
      </header>

      {history.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center gap-3 py-6">
          <p className="text-sm text-ink-2">아직 플레이 기록이 없어요. 한 판 하면 여기에 쌓여요.</p>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onPlay('suika')}>
            수박 게임 시작
          </button>
        </div>
      ) : (
        <>
          <p className="pt-2.5 text-xs text-ink-3">
            오늘 <b className="tabular-nums text-ink-2">{today.length}판</b> · <span className="tabular-nums">{formatTime(todaySeconds)}</span>
            {todayBests > 0 && (
              <>
                {' '}
                · 신기록 <b className="tabular-nums text-ink-2">{todayBests}번</b>
              </>
            )}
          </p>
          <ul className="divide-y divide-line">
            {history.slice(0, SHOWN).map((h, i) => {
              const meta = GAMES[h.game];
              return (
                <li key={`${h.at}-${i}`} className="flex items-center gap-3 py-2.5">
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg text-lg ${TONE[meta.tone].soft}`} aria-hidden="true">
                    <Emoji e={meta.emoji} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex min-w-0 items-baseline gap-1.5 text-sm font-bold">
                      <span className="truncate">{meta.name}</span>
                      {h.best && <span className="shrink-0 text-[11px] font-bold text-berry-ink">신기록</span>}
                    </p>
                    <p className="truncate text-xs text-ink-3">
                      {relativeTime(h.at)} · {formatTime(h.seconds)}
                      {h.stage ? ` · 스테이지 ${h.stage}${h.won ? ' 클리어' : ''}` : h.game === 'memory' && h.won !== undefined ? (h.won ? ' · 클리어' : ' · 실패') : ''}
                    </p>
                  </div>
                  <p className="shrink-0 font-display text-lg leading-tight tabular-nums">
                    {formatNumber(h.score)}
                    {meta.unit === '%' && <span className="text-sm">%</span>}
                  </p>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm shrink-0 text-ink-2" onClick={() => onPlay(h.game)} aria-label={`${meta.name} 다시 하기`}>
                    <RotateCcw className="h-4 w-4" strokeWidth={2.5} />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};
