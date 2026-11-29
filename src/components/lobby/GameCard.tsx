import React from 'react';
import { ChevronRight } from 'lucide-react';
import { GameMeta, KIND_LABEL, TONE } from '../../constants';
import { formatNumber } from '../../utils/format';
import { Emoji } from '../ui/Emoji';

interface GameCardProps {
  meta: GameMeta;
  best: number;
  plays: number;
  /** The game played last */
  recent?: boolean;
  onPlay: () => void;
}

/**
 * One game on the shelf: its picture in a tinted square, the name, and the player's best.
 * Small on purpose, so the list stays easy to scan as more games come in.
 */
export const GameCard: React.FC<GameCardProps> = ({ meta, best, plays, recent = false, onPlay }) => {
  const tone = TONE[meta.tone];
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={`${meta.name} 플레이${recent ? ' (최근에 한 게임)' : ''}`}
      className="group flex h-full w-full min-w-0 items-center gap-3 rounded-2xl border border-line bg-surface p-2.5 text-left transition-colors hover:border-line-strong hover:bg-surface-2 active:bg-surface-3 sm:p-3"
    >
      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl text-[1.8rem] leading-none sm:h-14 sm:w-14 sm:text-[2.1rem] ${tone.soft}`} aria-hidden="true">
        <Emoji e={meta.emoji} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-display text-[1.05rem] leading-tight sm:text-lg">{meta.name}</span>
          {recent && <span className={`hidden shrink-0 text-[11px] font-bold sm:inline ${tone.ink}`}>최근</span>}
        </span>
        <span className="mt-0.5 hidden truncate text-xs text-ink-3 sm:block">
          {KIND_LABEL[meta.kind]} · {meta.desc}
        </span>
        <span className="mt-0.5 truncate text-xs text-ink-2 sm:mt-1">
          {plays > 0 ? (
            <>
              최고{' '}
              <b className={`font-display text-[0.95rem] tabular-nums ${tone.ink}`}>
                {formatNumber(best)}
                {meta.unit ?? '점'}
              </b>
              <span className="hidden text-ink-3 sm:inline"> · {formatNumber(plays)}판</span>
            </>
          ) : (
            <span className="text-ink-3">아직 안 해 봤어요</span>
          )}
        </span>
      </span>
      <ChevronRight className="hidden h-4 w-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5 sm:block" strokeWidth={2.5} aria-hidden="true" />
    </button>
  );
};
