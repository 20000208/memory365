import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Download, FilePlus2, Minus, Pencil, Plus, RotateCcw, Wallpaper } from 'lucide-react';
import { GameResult, GameReward, GameSettings } from '../../types';
import { GAMES } from '../../constants';
import { playSound } from '../../utils/audio';
import { HAPTIC, vibrate } from '../../utils/haptics';
import { celebrate } from '../../utils/fx';
import { randomSeed, seededRandom } from '../../utils/rng';
import { formatTime } from '../../utils/format';
import { emojiSrc } from '../../utils/emoji';
import { BoardOverlay, GameFrame, Hud, HudStat, ScreenOverlay } from '../game/GameFrame';
import { StartCard } from '../game/StartCard';
import { ResultCard } from '../game/ResultCard';
import { Segmented } from '../ui/Segmented';
import { Emoji } from '../ui/Emoji';
import { GRID, Pixels, compare } from './similarity';
import { DrawMode, MODES, MODE_ORDER } from './modes';
import { Studio, StudioHandle, StudioStatus } from './Studio';
import { Bg, DEFAULT_BG } from './paint';
import { loadFree, saveFree } from './freeStore';

const PLAYER_ICONS = ['🍓', '🍊', '🍋', '🍏', '🫐', '🍇'];
const MAX_PLAYERS = 6;
const SETUP_KEY = 'fruit_arcade_draw_setup';

interface Setup {
  mode: DrawMode;
  players: number;
  rounds: number;
}
const DEFAULT_SETUP: Setup = { mode: 'mid', players: 2, rounds: 3 };

function loadSetup(): Setup {
  try {
    const s = { ...DEFAULT_SETUP, ...JSON.parse(localStorage.getItem(SETUP_KEY) || '{}') };
    return {
      mode: MODE_ORDER.includes(s.mode) ? s.mode : 'mid',
      players: Math.max(1, Math.min(MAX_PLAYERS, Math.round(Number(s.players)) || 2)),
      rounds: [3, 5].includes(s.rounds) ? s.rounds : 3,
    };
  } catch {
    return DEFAULT_SETUP;
  }
}

interface Entry {
  player: number;
  image: string;
  sync: number;
}

interface Standing {
  wins: number;
  total: number;
  best: number;
}

type Phase = 'intro' | 'draw' | 'scoring' | 'reveal';

const playerName = (i: number) => `${PLAYER_ICONS[i]} ${i + 1}P`;

// ───────── pictures → pixels for the 싱크율 ─────────

type Box = { x0: number; y0: number; x1: number; y1: number };

/** The part of a canvas that has anything on it */
function boxOf(c: HTMLCanvasElement): Box | null {
  const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
  let x0 = c.width;
  let y0 = c.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++)
      if (d[(y * c.width + x) * 4 + 3] > 40) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Crop to what's drawn and fit it into the GRID square, so size and position don't matter */
function normalize(src: HTMLCanvasElement, box: Box): Pixels {
  const c = document.createElement('canvas');
  c.width = c.height = GRID;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  const bw = box.x1 - box.x0 + 1;
  const bh = box.y1 - box.y0 + 1;
  const s = (GRID - 4) / Math.max(bw, bh);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, box.x0, box.y0, bw, bh, (GRID - bw * s) / 2, (GRID - bh * s) / 2, bw * s, bh * s);
  return { size: GRID, data: g.getImageData(0, 0, GRID, GRID).data };
}

const refCache = new Map<string, Promise<Pixels | null>>();
/** The fruit's picture as pixels (null if it can't be loaded) */
function referenceOf(emoji: string): Promise<Pixels | null> {
  let p = refCache.get(emoji);
  if (!p) {
    p = new Promise<Pixels | null>((resolve) => {
      const src = emojiSrc(emoji);
      if (!src) return resolve(null);
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = c.height = 240;
        c.getContext('2d')!.drawImage(img, 0, 0, 240, 240);
        const box = boxOf(c);
        resolve(box ? normalize(c, box) : null);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
    refCache.set(emoji, p);
  }
  return p;
}

function fileStamp(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

interface Props {
  settings: GameSettings;
  dark: boolean;
  best: number;
  /** Start the round right away instead of showing the start card */
  autoStart?: boolean;
  isPaused: boolean;
  onUnlockAchieve: (id: string) => void;
  onGameComplete: (result: GameResult) => GameReward;
  onRoundChange: (active: boolean) => void;
  onExit: () => void;
  onHelp?: () => void;
}

export const FruitDrawGame: React.FC<Props> = ({ settings, best, autoStart = false, isPaused, onUnlockAchieve, onGameComplete, onRoundChange, onExit, onHelp }) => {
  const [setup, setSetup] = useState<Setup>(loadSetup);
  const [gameState, setGameState] = useState<'IDLE' | 'PLAYING' | 'OVER'>('IDLE');
  const [phase, setPhase] = useState<Phase>('intro');
  const [prompts, setPrompts] = useState<[string, string][]>([]);
  const [round, setRound] = useState(0);
  const [turn, setTurn] = useState(0);
  const [entries, setEntries] = useState<Entry[][]>([]);
  const [standings, setStandings] = useState<Standing[]>([]);
  const [left, setLeft] = useState(0);
  const [reward, setReward] = useState<GameReward | null>(null);
  const [final, setFinal] = useState<{ order: number[]; best: number; seconds: number } | null>(null);
  const [status, setStatus] = useState<StudioStatus>({ tool: '펜', zoom: 100 });
  const [elapsed, setElapsed] = useState(0);
  const [askNew, setAskNew] = useState(false);
  const [saved, setSaved] = useState(false);

  // The round in play, for timers and pointer handlers
  const game = useRef({ setup, round: 0, turn: 0, prompts: [] as [string, string][], entries: [] as Entry[][], standings: [] as Standing[], started: 0 });
  const studio = useRef<StudioHandle | null>(null);
  const leftRef = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const live = useRef({ onUnlockAchieve, onGameComplete, settings });
  live.current = { onUnlockAchieve, onGameComplete, settings };
  const gameStateRef = useRef(gameState);
  gameStateRef.current = gameState;

  const mode = MODES[gameState === 'IDLE' ? setup.mode : game.current.setup.mode];
  const free = mode.id === 'free';
  const freeRef = useRef(free);
  freeRef.current = free && gameState === 'PLAYING';

  const changeSetup = (next: Setup) => {
    setSetup(next);
    try {
      localStorage.setItem(SETUP_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    onRoundChange(gameState === 'PLAYING');
  }, [gameState, onRoundChange]);

  // ───────── FREE: the page is kept on this device ─────────

  const saveTimer = useRef(0);
  const freeCanvas = useRef<HTMLCanvasElement | null>(null);
  const lastBg = useRef<Bg>(DEFAULT_BG);
  const saveNow = () => {
    saveTimer.current = 0;
    const c = freeCanvas.current;
    if (!c) return;
    const bg = studio.current?.bg() ?? lastBg.current;
    lastBg.current = bg;
    c.toBlob((b) => b && saveFree({ image: b, bg }), 'image/png');
  };
  const onEdit = useCallback(() => {
    if (!freeRef.current) return;
    lastBg.current = studio.current?.bg() ?? lastBg.current;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(saveNow, 800);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(
    () => () => {
      if (saveTimer.current) {
        window.clearTimeout(saveTimer.current);
        saveNow();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const startFree = (s: Setup) => {
    game.current = { setup: s, round: 0, turn: 0, prompts: [], entries: [], standings: [], started: Date.now() };
    setPrompts([]);
    setReward(null);
    setFinal(null);
    setElapsed(0);
    setPhase('draw');
    setGameState('PLAYING');
    playSound('click', settings);
    requestAnimationFrame(async () => {
      const st = studio.current;
      if (!st) return;
      st.reset();
      freeCanvas.current = st.canvas();
      const kept = await loadFree();
      if (kept) {
        lastBg.current = kept.bg;
        st.setBg(kept.bg);
        await st.load(kept.image);
      }
    });
  };

  const handleStartGame = () => {
    const s = setup;
    if (s.mode === 'free') {
      startFree(s);
      return;
    }
    const rand = seededRandom(randomSeed());
    const pool = [...MODES[s.mode].pool];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, s.rounds);
    const stand = Array.from({ length: s.players }, () => ({ wins: 0, total: 0, best: 0 }));
    game.current = { setup: s, round: 0, turn: 0, prompts: picked, entries: [[]], standings: stand, started: Date.now() };
    // Keep the FREE page before leaving it, and don't show it behind the first word
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveNow();
    }
    freeCanvas.current = null;
    studio.current?.reset();
    setPrompts(picked);
    setRound(0);
    setTurn(0);
    setEntries([[]]);
    setStandings(stand);
    setReward(null);
    setFinal(null);
    setPhase('intro');
    setGameState('PLAYING');
    playSound('click', settings);
    // Warm up the first pictures so scoring is instant
    picked.forEach(([e]) => referenceOf(e));
  };

  // "한 판 더" and "처음부터" skip the start card
  useEffect(() => {
    if (autoStart) handleStartGame();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const beginDrawing = () => {
    studio.current?.reset();
    leftRef.current = game.current.setup.mode === 'free' ? 0 : MODES[game.current.setup.mode].seconds;
    setLeft(leftRef.current);
    setPhase('draw');
    playSound('click', settings);
  };

  /** Done (or out of time): score the drawing, then the next player or the round's results */
  const finishDrawing = async () => {
    if (phaseRef.current !== 'draw' || game.current.setup.mode === 'free') return;
    setPhase('scoring');
    phaseRef.current = 'scoring';
    const g = game.current;
    const canvas = studio.current!.canvas()!;
    const box = boxOf(canvas);
    const ref = await referenceOf(g.prompts[g.round][0]);
    const sync = box && ref ? compare(normalize(canvas, box), ref).sync : 0;
    // A small copy on paper for the results
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = 200;
    const t = thumb.getContext('2d')!;
    t.fillStyle = '#ffffff';
    t.fillRect(0, 0, 200, 200);
    t.imageSmoothingQuality = 'high';
    t.drawImage(canvas, 0, 0, 200, 200);
    const entry = { player: g.turn, image: thumb.toDataURL('image/png'), sync };
    // The next player must not see it
    studio.current?.reset();
    g.entries = g.entries.map((r, i) => (i === g.round ? [...r, entry] : r));
    setEntries(g.entries);
    if (sync >= 70) live.current.onUnlockAchieve('draw_70');
    if (sync >= 90) live.current.onUnlockAchieve('draw_90');

    if (g.turn < g.setup.players - 1) {
      g.turn += 1;
      setTurn(g.turn);
      setPhase('intro');
      playSound('flip', live.current.settings);
      return;
    }
    // Everyone drew: the closest picture(s) take the round
    const list = g.entries[g.round];
    const top = Math.max(...list.map((e) => e.sync));
    g.standings = g.standings.map((s, i) => {
      const e = list.find((x) => x.player === i)!;
      const won = g.setup.players > 1 && top > 0 && e.sync === top;
      return { wins: s.wins + (won ? 1 : 0), total: s.total + e.sync, best: Math.max(s.best, e.sync) };
    });
    setStandings(g.standings);
    setPhase('reveal');
    playSound('victory', live.current.settings);
    vibrate(HAPTIC.match, live.current.settings);
  };
  const finishRef = useRef(finishDrawing);
  finishRef.current = finishDrawing;

  const nextRound = () => {
    const g = game.current;
    if (g.round < g.setup.rounds - 1) {
      g.round += 1;
      g.turn = 0;
      g.entries = [...g.entries, []];
      setEntries(g.entries);
      setRound(g.round);
      setTurn(0);
      setPhase('intro');
      playSound('click', settings);
      return;
    }
    // The end: most rounds won, then the higher total
    const order = g.standings.map((_, i) => i).sort((a, b) => g.standings[b].wins - g.standings[a].wins || g.standings[b].total - g.standings[a].total);
    const bestSync = Math.max(0, ...g.standings.map((s) => s.best));
    const seconds = Math.round((Date.now() - g.started) / 1000);
    setFinal({ order, best: bestSync, seconds });
    setGameState('OVER');
    if (g.setup.players >= 3) live.current.onUnlockAchieve('draw_party');
    const r = live.current.onGameComplete({ game: 'draw', score: bestSync, seconds });
    setReward(r);
    playSound('victory', settings);
    if (r.newBest && settings.celebrateEffect) celebrate();
  };

  // The drawing clock (stops while paused)
  useEffect(() => {
    if (phase !== 'draw' || isPaused || free) return;
    let raf = 0;
    let last = performance.now();
    const loop = (time: number) => {
      leftRef.current = Math.max(0, leftRef.current - (time - last) / 1000);
      last = time;
      setLeft(leftRef.current);
      if (leftRef.current <= 0) {
        playSound('warn', live.current.settings);
        finishRef.current();
        return;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, isPaused, free]);

  // FREE: how long you've been drawing
  useEffect(() => {
    if (!free || gameState !== 'PLAYING' || isPaused) return;
    const id = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [free, gameState, isPaused]);

  const savePicture = async () => {
    const blob = await studio.current?.exportPng();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `과일그림-${fileStamp()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    playSound('click', settings);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
  };

  const newPage = () => {
    setAskNew(false);
    studio.current?.reset();
    saveFree(null);
    setElapsed(0);
    playSound('drop', settings);
  };

  // Keys: Space / Enter start from the start card
  const keyRef = useRef({ start: handleStartGame });
  keyRef.current = { start: handleStartGame };
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (gameStateRef.current === 'IDLE' && (e.code === 'Space' || e.code === 'Enter') && !(e.target as HTMLElement | null)?.closest?.('button')) {
        e.preventDefault();
        keyRef.current.start();
      }
    };
    window.addEventListener('keydown', onDown);
    return () => window.removeEventListener('keydown', onDown);
  }, []);

  const prompt = prompts[round];
  const players = gameState === 'IDLE' ? setup.players : game.current.setup.players;
  const solo = players === 1;
  const roundEntries = entries[round] ?? [];
  const roundTop = Math.max(0, ...roundEntries.map((e) => e.sync));
  const bestSoFar = Math.max(0, ...standings.map((s) => s.best));
  const seconds = mode.seconds || 1;
  const drawing = gameState === 'PLAYING' && phase === 'draw' && !isPaused && !askNew;

  return (
    <>
      <GameFrame
        hud={
          free && gameState !== 'IDLE' ? (
            <Hud>
              <HudStat label="모드" value="FREE" />
              <HudStat label="도구" value={status.tool} />
              <HudStat label="확대" value={`${status.zoom}%`} />
              <HudStat label="그린 시간" value={formatTime(elapsed)} />
            </Hud>
          ) : (
            <Hud>
              <HudStat label="라운드" value={gameState === 'IDLE' ? '–' : `${round + 1}/${game.current.setup.rounds}`} />
              <HudStat label="차례" value={gameState === 'PLAYING' ? playerName(turn) : '–'} />
              <HudStat label="남은 시간" value={phase === 'draw' && gameState === 'PLAYING' ? `${Math.ceil(left)}초` : '–'} tone={phase === 'draw' && gameState === 'PLAYING' && left <= 5 ? 'warn' : 'default'} />
              <HudStat label="최고 싱크율" value={`${Math.max(best, bestSoFar)}%`} tone={bestSoFar > best && best > 0 ? 'hot' : 'default'} />
            </Hud>
          )
        }
        board={
          <div className="board-fit w-full" style={{ maxWidth: 'calc((100dvh - var(--board-offset)) * 0.7333)' }}>
            <div className="@container relative aspect-[440/600] w-full select-none overflow-clip rounded-[28px] border border-line bg-grape-soft shadow-pop">
              {/* Prompt (or the FREE page's own buttons) */}
              <div className="absolute inset-x-[4%] top-[2.5%] flex h-[7%] items-center gap-[1.5cqw]">
                {free && gameState !== 'IDLE' ? (
                  <>
                    <span className="chip h-full min-w-0 flex-1 justify-center bg-surface px-[3cqw] font-display text-[4.4cqw]">
                      <span className="truncate">자유 그리기</span>
                    </span>
                    <button type="button" onClick={() => studio.current?.openSheet('bg')} disabled={!drawing} className="btn h-full shrink-0 gap-[1cqw] rounded-[2.5cqw] px-[2.5cqw] text-[3.4cqw]">
                      <Wallpaper className="h-[4.2cqw] w-[4.2cqw]" strokeWidth={2.4} /> 배경
                    </button>
                    <button type="button" onClick={() => setAskNew(true)} disabled={!drawing} aria-label="새 그림" title="새 그림" className="btn h-full w-[9.5cqw] shrink-0 rounded-[2.5cqw] px-0">
                      <FilePlus2 className="h-[4.4cqw] w-[4.4cqw]" strokeWidth={2.4} />
                    </button>
                    <button type="button" onClick={savePicture} disabled={gameState !== 'PLAYING'} className="btn btn-grape h-full shrink-0 gap-[1cqw] rounded-[2.5cqw] px-[2.5cqw] text-[3.4cqw]">
                      {saved ? <Check className="h-[4.2cqw] w-[4.2cqw]" strokeWidth={3} /> : <Download className="h-[4.2cqw] w-[4.2cqw]" strokeWidth={2.6} />}
                      {saved ? '저장함' : '저장'}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="chip h-full min-w-0 flex-1 justify-center gap-[1.5cqw] bg-surface px-[3cqw] font-display text-[4.6cqw]">
                      {gameState === 'PLAYING' && prompt ? (
                        <>
                          <span className="text-[3.2cqw] font-bold text-ink-3">제시어</span>
                          {mode.show === 'always' && (
                            <span className="text-[6cqw] leading-none">
                              <Emoji e={prompt[0]} />
                            </span>
                          )}
                          <span className="truncate">{prompt[1]}</span>
                        </>
                      ) : (
                        '🎨 과일 그리기'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => finishRef.current()}
                      disabled={phase !== 'draw' || gameState !== 'PLAYING'}
                      className="btn btn-grape h-full shrink-0 gap-[0.8cqw] rounded-[2.5cqw] px-[3cqw] text-[3.8cqw]"
                    >
                      <Check className="h-[4.4cqw] w-[4.4cqw]" strokeWidth={3} /> 완성!
                    </button>
                  </>
                )}
              </div>
              {!free && (
                <div className="absolute inset-x-[4%] top-[10.5%] h-[1.2%] overflow-hidden rounded-full bg-surface/70">
                  <span className={`block h-full ${left <= 5 ? 'bg-berry' : 'bg-grape'}`} style={{ width: phase === 'draw' && gameState === 'PLAYING' ? `${(left / seconds) * 100}%` : '0%' }} />
                </div>
              )}

              <Studio ref={studio} enabled={drawing} free={free} settings={settings} onEdit={onEdit} onStatus={setStatus} />

              {/* FREE: start over? */}
              {askNew && (
                <BoardOverlay>
                  <div className="panel w-full max-w-[280px] p-5 text-center animate-pop-in" role="alertdialog" aria-label="새 그림">
                    <p className="font-display text-xl">새 그림을 시작할까요?</p>
                    <p className="mt-1 text-xs text-ink-2">지금 그림은 지워져요. 남기고 싶으면 먼저 저장하세요.</p>
                    <div className="mt-4 flex gap-2">
                      <button type="button" className="btn btn-sm btn-primary flex-1" onClick={newPage}>
                        새 그림
                      </button>
                      <button type="button" className="btn btn-sm flex-1" onClick={() => setAskNew(false)} autoFocus>
                        취소
                      </button>
                    </div>
                  </div>
                </BoardOverlay>
              )}

              {/* Before each drawing: whose turn, and the word */}
              {gameState === 'PLAYING' && phase === 'intro' && prompt && (
                <BoardOverlay>
                  <div className="panel w-full max-w-[300px] p-5 text-center animate-pop-in">
                    <p className="text-xs font-bold text-ink-3">
                      {mode.label} · 라운드 {round + 1} / {game.current.setup.rounds}
                    </p>
                    <p className="mt-2 text-xs font-bold text-ink-3">제시어</p>
                    {mode.show !== 'never' && (
                      <p className="mt-1 text-6xl leading-none">
                        <Emoji e={prompt[0]} />
                      </p>
                    )}
                    <p className="mt-1 font-display text-4xl">{prompt[1]}</p>
                    {mode.show === 'intro' && <p className="mt-1 text-xs font-bold text-grape-ink">그리기를 시작하면 그림이 사라져요. 잘 봐 두세요!</p>}
                    {mode.show === 'never' && <p className="mt-1 text-xs font-bold text-grape-ink">그림 없이 이름만 보고 그려요</p>}
                    <p className="mt-4 font-display text-xl">{solo ? '그릴 준비 됐나요?' : `${playerName(turn)} 차례예요!`}</p>
                    {!solo && <p className="mt-1 text-xs text-ink-2">다른 사람은 화면을 보지 마세요 🙈</p>}
                    <button type="button" className="btn btn-lg btn-grape mt-4 w-full" onClick={beginDrawing} autoFocus>
                      <Pencil className="h-5 w-5" strokeWidth={2.5} /> 그리기 시작 ({mode.seconds}초)
                    </button>
                  </div>
                </BoardOverlay>
              )}
              {phase === 'scoring' && (
                <BoardOverlay>
                  <p className="panel px-5 py-3 font-display text-lg animate-pop-in">🔍 싱크율 재는 중…</p>
                </BoardOverlay>
              )}

              {/* After everyone drew: the pictures side by side */}
              {gameState === 'PLAYING' && phase === 'reveal' && prompt && (
                <BoardOverlay>
                  <div className="panel max-h-full w-full max-w-[340px] overflow-y-auto p-4 text-center animate-pop-in">
                    <p className="text-xs font-bold text-ink-3">
                      라운드 {round + 1} 결과 · {prompt[1]}
                    </p>
                    <div className="mt-2 flex items-center justify-center gap-2">
                      <span className="text-4xl leading-none">
                        <Emoji e={prompt[0]} />
                      </span>
                      <span className="text-left text-[11px] font-bold text-ink-3">
                        이 그림과
                        <br />
                        얼마나 닮았을까요?
                      </span>
                    </div>
                    <ul className={`mt-3 grid gap-2 ${roundEntries.length === 1 ? 'grid-cols-1' : roundEntries.length <= 4 ? 'grid-cols-2' : 'grid-cols-3'}`}>
                      {roundEntries.map((e) => {
                        const top = !solo && e.sync === roundTop && roundTop > 0;
                        return (
                          <li key={e.player} className={`relative rounded-2xl border border-line p-1.5 ${top ? 'bg-mango-soft' : 'bg-surface-2'}`}>
                            {top && <span className="absolute -right-2 -top-3 text-2xl">👑</span>}
                            <img src={e.image} alt={`${playerName(e.player)}의 그림`} className={`mx-auto aspect-square w-full rounded-xl border border-line ${solo ? 'max-w-[180px]' : ''}`} />
                            <p className="mt-1 text-xs font-bold">{playerName(e.player)}</p>
                            <p className="font-display text-xl leading-none tabular-nums">{e.sync}%</p>
                          </li>
                        );
                      })}
                    </ul>
                    {!solo && (
                      <p className="mt-2 text-xs text-ink-2">
                        {roundTop > 0
                          ? `${roundEntries
                              .filter((e) => e.sync === roundTop)
                              .map((e) => playerName(e.player))
                              .join(', ')} 승리! +1점`
                          : '아무도 그리지 않았어요'}
                      </p>
                    )}
                    {!solo && (
                      <div className="mt-2 flex flex-wrap justify-center gap-1" aria-label="지금까지 점수">
                        {standings.map((st, i) => (
                          <span key={i} className={`chip h-6 px-2 text-[11px] font-bold ${st.wins === Math.max(...standings.map((x) => x.wins)) && st.wins > 0 ? 'bg-mango-soft' : 'bg-surface-2'}`}>
                            {playerName(i)} {st.wins}점
                          </span>
                        ))}
                      </div>
                    )}
                    <button type="button" className="btn btn-grape mt-3 w-full" onClick={nextRound} autoFocus>
                      {round < game.current.setup.rounds - 1 ? '다음 라운드' : '최종 결과 보기'}
                    </button>
                  </div>
                </BoardOverlay>
              )}

              {gameState === 'IDLE' && (
                <BoardOverlay>
                  <StartCard meta={GAMES.draw} best={best} onStart={handleStartGame} onHelp={onHelp}>
                    <div className="space-y-2 text-left">
                      <div role="group" aria-label="모드" className="grid grid-cols-5 gap-1">
                        {MODE_ORDER.map((id) => {
                          const m = MODES[id];
                          const on = setup.mode === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={on}
                              onClick={() => changeSetup({ ...setup, mode: id })}
                              className={`min-w-0 rounded-xl border border-line px-0.5 py-2 text-center transition-all ${on ? '-translate-y-0.5 bg-mango text-on-bright shadow-hard-sm' : 'bg-surface-2 hover:bg-surface-3'}`}
                            >
                              <span className="block truncate font-display text-[13px] leading-tight">{m.label}</span>
                              <span className={`mt-0.5 block truncate text-[10px] font-semibold ${on ? 'text-on-bright/75' : 'text-ink-3'}`}>{m.sub}</span>
                            </button>
                          );
                        })}
                      </div>
                      <p className="text-center text-[11px] font-bold text-ink-2">{MODES[setup.mode].desc}</p>
                      {setup.mode !== 'free' && (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-ink-2">함께 그릴 사람</span>
                            <span className="flex items-center gap-1">
                              <button
                                type="button"
                                className="btn btn-icon btn-sm"
                                onClick={() => changeSetup({ ...setup, players: Math.max(1, setup.players - 1) })}
                                disabled={setup.players <= 1}
                                aria-label="한 명 빼기"
                              >
                                <Minus className="h-4 w-4" strokeWidth={3} />
                              </button>
                              <span className="w-12 text-center font-display text-lg tabular-nums">{setup.players}명</span>
                              <button
                                type="button"
                                className="btn btn-icon btn-sm"
                                onClick={() => changeSetup({ ...setup, players: Math.min(MAX_PLAYERS, setup.players + 1) })}
                                disabled={setup.players >= MAX_PLAYERS}
                                aria-label="한 명 더"
                              >
                                <Plus className="h-4 w-4" strokeWidth={3} />
                              </button>
                            </span>
                          </div>
                          <Segmented<number>
                            ariaLabel="라운드"
                            columns={2}
                            value={setup.rounds}
                            onChange={(v) => changeSetup({ ...setup, rounds: v })}
                            options={[
                              { value: 3, label: '3라운드' },
                              { value: 5, label: '5라운드' },
                            ]}
                          />
                        </>
                      )}
                    </div>
                  </StartCard>
                </BoardOverlay>
              )}
            </div>
          </div>
        }
        panel={
          <div className="panel space-y-3 p-4">
            <h3 className="font-display text-lg">{free && gameState !== 'IDLE' ? '자유 그리기' : '플레이 방법'}</h3>
            {free && gameState !== 'IDLE' ? (
              <ul className="space-y-2 text-sm">
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-grape-soft text-base shadow-none" aria-hidden="true">
                    🎨
                  </span>
                  <span>
                    붓 8가지 · 진하기 · <b>손떨림 보정</b> · 대칭 그리기
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-berry-soft text-base shadow-none" aria-hidden="true">
                    🌈
                  </span>
                  <span>
                    <b>배경</b>은 색 · 그라데이션 · 무늬 · 투명, 채우기도 그라데이션으로
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-mango-soft text-base shadow-none" aria-hidden="true">
                    🔍
                  </span>
                  <span>
                    두 손가락이나 마우스 휠로 <b>800%까지 확대</b>해서 꼼꼼하게
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-melon-soft text-base shadow-none" aria-hidden="true">
                    🖼️
                  </span>
                  <span>
                    <b>저장</b>하면 그림 파일로 받아요. 그리던 그림은 이 기기에 남아요
                  </span>
                </li>
              </ul>
            ) : (
              <ul className="space-y-2 text-sm">
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-grape-soft text-base shadow-none" aria-hidden="true">
                    👥
                  </span>
                  <span>
                    한 화면을 <b>돌려 가며</b> 1~6명이 차례로 그려요
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-berry-soft text-base shadow-none" aria-hidden="true">
                    🎨
                  </span>
                  <span>
                    <b>뉴비 → 전문가</b>로 갈수록 시간이 줄고 정답 그림을 덜 보여 줘요
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-mango-soft text-base shadow-none" aria-hidden="true">
                    🔍
                  </span>
                  <span>
                    모양 · 색 · 위치가 닮을수록 <b>싱크율</b>이 올라가요
                  </span>
                </li>
                <li className="flex items-center gap-2.5">
                  <span className="sticker h-8 w-8 shrink-0 bg-melon-soft text-base shadow-none" aria-hidden="true">
                    👑
                  </span>
                  <span>
                    라운드마다 싱크율 <b>1등이 1점</b>, 점수가 가장 많으면 우승
                  </span>
                </li>
              </ul>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="hidden text-xs text-ink-3 sm:block short:hidden">{free && gameState !== 'IDLE' ? '스페이스 + 끌기로 옮기기 · 0 맞춤' : 'Ctrl+Z 되돌리기 · 랭킹 없는 파티 게임'}</p>
              <button
                type="button"
                className="btn btn-sm ml-auto"
                onClick={(e) => {
                  e.currentTarget.blur();
                  if (free) {
                    setAskNew(false);
                    setGameState('IDLE');
                  } else handleStartGame();
                }}
                disabled={gameState === 'IDLE'}
              >
                <RotateCcw className="h-4 w-4" strokeWidth={2.5} /> {free ? '모드 바꾸기' : '다시 시작'}
              </button>
            </div>
          </div>
        }
      />

      {gameState === 'OVER' && final && (
        <ScreenOverlay>
          <ResultCard
            game="draw"
            emoji={solo ? '🎨' : '🏆'}
            title={
              solo
                ? '그림 완성!'
                : final.order.filter((i) => standings[i].wins === standings[final.order[0]].wins && standings[i].total === standings[final.order[0]].total).length > 1
                  ? '공동 우승!'
                  : `${playerName(final.order[0])} 우승!`
            }
            subtitle={
              solo
                ? `${mode.label} · 그림 ${game.current.setup.rounds}장 · 평균 싱크율 ${Math.round(standings[0].total / game.current.setup.rounds)}%`
                : `${mode.label} · ${players}명 · ${game.current.setup.rounds}라운드`
            }
            tone="grape"
            score={final.best}
            scoreLabel="최고 싱크율"
            unit="%"
            stats={
              solo
                ? [
                    { label: '그린 그림', value: `${game.current.setup.rounds}장` },
                    { label: '평균 싱크율', value: `${Math.round(standings[0].total / game.current.setup.rounds)}%` },
                    { label: '최고 싱크율', value: `${standings[0].best}%` },
                    { label: '걸린 시간', value: formatTime(final.seconds) },
                  ]
                : final.order.slice(0, 4).map((i, rank) => ({
                    label: `${['🥇', '🥈', '🥉', '4등'][rank]} ${playerName(i)}`,
                    value: `${standings[i].wins}승 · 평균 ${Math.round(standings[i].total / game.current.setup.rounds)}%`,
                  }))
            }
            reward={reward}
            ranked={false}
            shareText={`🎨 과일 그리기 ${mode.label} 모드에서 싱크율 ${final.best}%로 그렸어요!`}
            shareUrl={`${window.location.origin}${window.location.pathname}`}
            onRetry={handleStartGame}
            onExit={onExit}
          />
        </ScreenOverlay>
      )}
    </>
  );
};
