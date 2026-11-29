import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Blend,
  Brush,
  ChevronLeft,
  Circle,
  Ellipsis,
  Eraser,
  Feather,
  Highlighter,
  Minus,
  PaintBucket,
  Paintbrush,
  Palette,
  PenLine,
  Pencil,
  Pipette,
  Plus,
  Rainbow,
  Redo2,
  Slash,
  SprayCan,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import { GameSettings } from '../../types';
import { playSound } from '../../utils/audio';
import { HsvPicker, SwatchGrid } from './ColorPicker';
import {
  BG_SWATCHES,
  BRUSHES,
  Bg,
  BrushId,
  DEFAULT_BG,
  DEFAULT_RECENT,
  FillMode,
  FillOp,
  Op,
  PALETTE,
  PX,
  Q,
  Region,
  SIZE,
  ShapeId,
  ShapeOp,
  StrokeOp,
  Sym,
  applyOp,
  brushMeta,
  fillRegion,
  fillStyle,
  isHex,
  lightness,
  maskCanvas,
  paintRegion,
  renderBg,
  renderShape,
  renderStroke,
  rgbHex,
} from './paint';

export type ToolId = 'brush' | 'eraser' | 'fill' | 'shape' | 'picker';
export type SheetId = 'color' | 'brush' | 'eraser' | 'fill' | 'shape' | 'more' | 'bg';
type ColorTarget = 'main' | 'second' | 'bg1' | 'bg2';

/** Undo steps kept; older steps are pressed into the page */
const MAX_UNDO = 60;
const SMOOTH = [0, 0.5, 0.72, 0.86];
const SIZE_STEPS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 100];
const MAX_ZOOM = 8;

const BRUSH_ICON: Record<BrushId, typeof Pencil> = {
  pen: PenLine,
  brush: Paintbrush,
  pencil: Pencil,
  marker: Brush,
  highlighter: Highlighter,
  spray: SprayCan,
  crayon: Feather,
  gradient: Rainbow,
};
const SHAPE_ICON: Record<ShapeId, typeof Pencil> = { line: Slash, rect: Square, ellipse: Circle };

// ───────── tool preferences (kept on this device) ─────────

interface Prefs {
  brush: BrushId;
  size: number;
  eraser: number;
  eraserAlpha: number;
  alphas: Partial<Record<BrushId, number>>;
  smooth: number;
  color: string;
  color2: string;
  rainbow: boolean;
  recent: string[];
  fillMode: FillMode;
  shape: ShapeId;
  shapeFilled: boolean;
  shapeAlpha: number;
  sym: Sym;
  grid: boolean;
}
const PREFS_KEY = 'fruit_arcade_draw_tools';
const DEFAULT_PREFS: Prefs = {
  brush: 'pen',
  size: 12,
  eraser: 24,
  eraserAlpha: 1,
  alphas: {},
  smooth: 1,
  color: '#e63946',
  color2: '#3a86ff',
  rainbow: false,
  recent: DEFAULT_RECENT,
  fillMode: 'solid',
  shape: 'ellipse',
  shapeFilled: false,
  shapeAlpha: 1,
  sym: 'none',
  grid: false,
};

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const pick = <T,>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);

function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<Prefs>;
    const alphas: Partial<Record<BrushId, number>> = {};
    for (const b of BRUSHES) if (typeof p.alphas?.[b.id] === 'number') alphas[b.id] = num(p.alphas[b.id], 0.05, 1, b.alpha);
    const recent = Array.isArray(p.recent) ? p.recent.filter((c): c is string => typeof c === 'string' && isHex(c)).slice(0, 7) : [];
    return {
      brush: pick(p.brush, BRUSHES.map((b) => b.id), DEFAULT_PREFS.brush),
      size: num(p.size, 1, 100, DEFAULT_PREFS.size),
      eraser: num(p.eraser, 1, 100, DEFAULT_PREFS.eraser),
      eraserAlpha: num(p.eraserAlpha, 0.1, 1, 1),
      alphas,
      smooth: Math.round(num(p.smooth, 0, 3, 1)),
      color: typeof p.color === 'string' && isHex(p.color) ? p.color : DEFAULT_PREFS.color,
      color2: typeof p.color2 === 'string' && isHex(p.color2) ? p.color2 : DEFAULT_PREFS.color2,
      rainbow: p.rainbow === true,
      recent: recent.length === 7 ? recent : DEFAULT_RECENT,
      fillMode: pick(p.fillMode, ['solid', 'linear', 'radial'] as const, 'solid'),
      shape: pick(p.shape, ['line', 'rect', 'ellipse'] as const, 'ellipse'),
      shapeFilled: p.shapeFilled === true,
      shapeAlpha: num(p.shapeAlpha, 0.05, 1, 1),
      sym: pick(p.sym, ['none', 'x', 'y', 'xy', 'radial'] as const, 'none'),
      grid: p.grid === true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

// ───────── small controls ─────────

const Slider: React.FC<{ label: string; value: number; min: number; max: number; step?: number; shown?: string; onChange: (v: number) => void }> = ({
  label,
  value,
  min,
  max,
  step = 1,
  shown,
  onChange,
}) => (
  <label className="block">
    <span className="flex items-center justify-between text-xs font-bold text-ink-2">
      <span>{label}</span>
      <span className="tabular-nums text-ink">{shown ?? value}</span>
    </span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="mt-1 h-6 w-full accent-[var(--grape-deep)]" />
  </label>
);

function Seg<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div>
      <p className="mb-1 text-xs font-bold text-ink-2">{label}</p>
      <div role="group" aria-label={label} className="grid gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            aria-pressed={v === value}
            onClick={() => onChange(v)}
            className={`h-8 min-w-0 truncate rounded-md px-1 text-xs font-bold ${v === value ? 'border border-line bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink'}`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

const ColorChip: React.FC<{ label: string; color: string; onClick: () => void }> = ({ label, color, onClick }) => (
  <button type="button" onClick={onClick} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border border-line bg-surface-2 px-2 text-xs font-bold text-ink-2 hover:bg-surface-3">
    <span className="h-5 w-5 shrink-0 rounded border border-line" style={{ background: color }} aria-hidden="true" />
    <span className="truncate">{label}</span>
  </button>
);

// ───────── the studio ─────────

export interface StudioHandle {
  /** The drawing (without the background) */
  canvas(): HTMLCanvasElement | null;
  /** A blank page with no history */
  reset(): void;
  hasInk(): boolean;
  openSheet(s: SheetId): void;
  /** Background + drawing as a PNG */
  exportPng(): Promise<Blob | null>;
  /** Just the drawing as a PNG (for keeping the FREE page) */
  drawingPng(): Promise<Blob | null>;
  /** Put a saved drawing on the page */
  load(image: Blob): Promise<void>;
  bg(): Bg;
  setBg(bg: Bg): void;
}

export interface StudioStatus {
  tool: string;
  zoom: number;
}

interface Props {
  enabled: boolean;
  free: boolean;
  settings: GameSettings;
  /** After every change to the page */
  onEdit?: () => void;
  onStatus?: (s: StudioStatus) => void;
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'wait' }
  | { kind: 'stroke'; id: number; op: StrokeOp; rect: DOMRect; sx: number; sy: number; last: number; p: number }
  | { kind: 'shape'; id: number; op: ShapeOp; rect: DOMRect }
  | { kind: 'fill'; id: number; op: FillOp; rect: DOMRect; region: Region }
  | { kind: 'picker'; id: number; rect: DOMRect }
  | { kind: 'pan'; id: number; x: number; y: number; tx: number; ty: number }
  | { kind: 'pinch'; d0: number; cx: number; cy: number; z0: number; tx0: number; ty0: number };

const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function workCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = PX;
  c.getContext('2d', { willReadFrequently: true });
  return c;
}

const toBlob = (c: HTMLCanvasElement) => new Promise<Blob | null>((resolve) => c.toBlob((b) => resolve(b), 'image/png'));

export const Studio = forwardRef<StudioHandle, Props>(({ enabled, free, settings, onEdit, onStatus }, ref) => {
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [tool, setTool] = useState<ToolId>('brush');
  const [sheet, setSheet] = useState<SheetId | null>(null);
  const [colorTab, setColorTab] = useState<'palette' | 'custom'>('palette');
  const [colorFor, setColorFor] = useState<{ target: ColorTarget; back: SheetId | null }>({ target: 'main', back: null });
  const [bg, setBgState] = useState<Bg>(DEFAULT_BG);
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [panning, setPanning] = useState(false);

  const paperRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const mainRef = useRef<HTMLCanvasElement | null>(null);
  const liveRef = useRef<HTMLCanvasElement | null>(null);
  const ringRef = useRef<HTMLDivElement | null>(null);
  const work = useRef<{ base: HTMLCanvasElement; scratch: HTMLCanvasElement; mask: HTMLCanvasElement; backup: HTMLCanvasElement } | null>(null);
  const hist = useRef({ ops: [] as Op[], redo: [] as Op[], baked: false });
  const view = useRef({ z: 1, tx: 0, ty: 0 });
  const gesture = useRef<Gesture>({ kind: 'none' });
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const raf = useRef(0);
  const spaceHeld = useRef(false);
  const prevTool = useRef<ToolId>('brush');

  const live = useRef({ prefs, tool, sheet, enabled, free, bg, settings, onEdit });
  live.current = { prefs, tool, sheet, enabled, free, bg, settings, onEdit };

  const w = () => {
    if (!work.current) work.current = { base: workCanvas(), scratch: workCanvas(), mask: workCanvas(), backup: workCanvas() };
    return work.current;
  };
  const mainCtx = () => mainRef.current?.getContext('2d', { willReadFrequently: true }) ?? null;

  const changePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const alphaOf = (p: Prefs, b: BrushId) => p.alphas[b] ?? brushMeta(b).alpha;

  // ───────── history ─────────

  const sync = () => {
    setCanUndo(hist.current.ops.length > 0);
    setCanRedo(hist.current.redo.length > 0);
  };

  const redraw = () => {
    const ctx = mainCtx();
    if (!ctx) return;
    const { base, scratch, mask } = w();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, PX, PX);
    if (hist.current.baked) ctx.drawImage(base, 0, 0);
    ctx.restore();
    for (const op of hist.current.ops) applyOp(ctx, op, scratch, mask);
  };

  const pushOp = (op: Op) => {
    const h = hist.current;
    h.ops.push(op);
    h.redo = [];
    if (h.ops.length > MAX_UNDO) {
      const { base, scratch, mask } = w();
      applyOp(base.getContext('2d', { willReadFrequently: true })!, h.ops.shift()!, scratch, mask);
      h.baked = true;
    }
    sync();
    live.current.onEdit?.();
  };

  const undo = () => {
    const h = hist.current;
    if (!h.ops.length || gesture.current.kind !== 'none') return;
    h.redo.push(h.ops.pop()!);
    redraw();
    sync();
    live.current.onEdit?.();
  };
  const redo = () => {
    const h = hist.current;
    const ctx = mainCtx();
    if (!h.redo.length || !ctx || gesture.current.kind !== 'none') return;
    const op = h.redo.pop()!;
    h.ops.push(op);
    const { scratch, mask } = w();
    applyOp(ctx, op, scratch, mask);
    sync();
    live.current.onEdit?.();
  };
  const clearPage = () => {
    if (!hist.current.ops.length && !hist.current.baked) return;
    const ctx = mainCtx();
    if (!ctx) return;
    const op: Op = { kind: 'clear' };
    const { scratch, mask } = w();
    applyOp(ctx, op, scratch, mask);
    pushOp(op);
    setSheet(null);
    playSound('drop', live.current.settings);
  };

  const clearLive = () => {
    const c = liveRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, PX, PX);
  };

  // ───────── view (zoom and pan) ─────────

  const applyView = () => {
    const v = view.current;
    const s = stageRef.current;
    if (s) {
      s.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.z})`;
      s.style.setProperty('--z', String(v.z));
    }
    setZoom(Math.round(v.z * 100));
  };
  const paperSize = () => paperRef.current?.clientWidth ?? 1;
  const clampView = () => {
    const v = view.current;
    const s = paperSize();
    v.z = clamp(v.z, 1, MAX_ZOOM);
    v.tx = clamp(v.tx, s - s * v.z, 0);
    v.ty = clamp(v.ty, s - s * v.z, 0);
  };
  /** Zoom to z keeping the point (cx, cy) of the paper where it is */
  const zoomAt = (z: number, cx: number, cy: number) => {
    const v = view.current;
    const nz = clamp(z, 1, MAX_ZOOM);
    const k = nz / v.z;
    v.tx = cx - (cx - v.tx) * k;
    v.ty = cy - (cy - v.ty) * k;
    v.z = nz;
    clampView();
    applyView();
  };
  const zoomBy = (f: number) => zoomAt(view.current.z * f, paperSize() / 2, paperSize() / 2);
  const resetView = () => {
    view.current = { z: 1, tx: 0, ty: 0 };
    applyView();
  };
  const local = (x: number, y: number) => {
    const p = paperRef.current!;
    const r = p.getBoundingClientRect();
    return [x - r.left - p.clientLeft, y - r.top - p.clientTop];
  };

  // ───────── reading the page ─────────

  const toPage = (cx: number, cy: number, rect: DOMRect): [number, number] => [((cx - rect.left) * SIZE) / rect.width, ((cy - rect.top) * SIZE) / rect.height];

  const colorAt = (x: number, y: number): string | null => {
    const ctx = mainCtx();
    if (!ctx) return null;
    const bx = clamp(Math.floor(x * Q), 0, PX - 1);
    const by = clamp(Math.floor(y * Q), 0, PX - 1);
    const m = ctx.getImageData(bx, by, 1, 1).data;
    let under = [255, 255, 255];
    if (live.current.free && bgRef.current) {
      const b = bgRef.current.getContext('2d', { willReadFrequently: true })!.getImageData(bx, by, 1, 1).data;
      const a = b[3] / 255;
      under = [0, 1, 2].map((i) => b[i] * a + 255 * (1 - a));
    }
    const a = m[3] / 255;
    return rgbHex(m[0] * a + under[0] * (1 - a), m[1] * a + under[1] * (1 - a), m[2] * a + under[2] * (1 - a));
  };

  // ───────── live drawing ─────────

  const renderLive = () => {
    raf.current = 0;
    const g = gesture.current;
    const c = liveRef.current;
    const lc = c?.getContext('2d');
    const ctx = mainCtx();
    if (!c || !lc || !ctx) return;
    if (g.kind === 'stroke' && g.op.brush === 'eraser') {
      // The eraser works on the page itself (from a copy taken when the line started)
      const { scratch, backup } = w();
      const s = scratch.getContext('2d', { willReadFrequently: true })!;
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.clearRect(0, 0, PX, PX);
      renderStroke(s, g.op);
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, PX, PX);
      ctx.drawImage(backup, 0, 0);
      ctx.globalAlpha = g.op.alpha;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(scratch, 0, 0);
      ctx.restore();
      return;
    }
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.clearRect(0, 0, PX, PX);
    if (g.kind === 'stroke') renderStroke(lc, g.op);
    else if (g.kind === 'shape') renderShape(lc, g.op);
    else if (g.kind === 'fill') {
      const { mask } = w();
      lc.save();
      lc.fillStyle = fillStyle(lc, g.op, g.region.box);
      lc.fillRect(0, 0, PX, PX);
      lc.globalCompositeOperation = 'destination-in';
      lc.drawImage(mask, 0, 0);
      lc.restore();
      const { x, y, x2, y2 } = g.op;
      if (Math.hypot(x2 - x, y2 - y) >= 6) {
        lc.save();
        lc.lineCap = 'round';
        for (const [col, wd] of [
          ['#ffffff', 5],
          ['#2b2b2b', 2],
        ] as const) {
          lc.strokeStyle = col;
          lc.fillStyle = col;
          lc.lineWidth = wd;
          lc.beginPath();
          lc.moveTo(x * Q, y * Q);
          lc.lineTo(x2 * Q, y2 * Q);
          lc.stroke();
          for (const [px, py] of [
            [x, y],
            [x2, y2],
          ]) {
            lc.beginPath();
            lc.arc(px * Q, py * Q, wd + 3, 0, Math.PI * 2);
            lc.fill();
          }
        }
        lc.restore();
      }
    }
  };
  const scheduleLive = () => {
    if (!raf.current) raf.current = requestAnimationFrame(renderLive);
  };

  /** Drop the line in progress (a second finger came down: it's a pinch, not a line) */
  const cancelGesture = () => {
    const g = gesture.current;
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    if (g.kind === 'stroke' && g.op.brush === 'eraser') {
      const ctx = mainCtx();
      if (ctx) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, PX, PX);
        ctx.drawImage(w().backup, 0, 0);
        ctx.restore();
      }
    }
    clearLive();
    gesture.current = { kind: 'none' };
  };

  const addPoint = (g: Extract<Gesture, { kind: 'stroke' }>, ev: PointerEvent) => {
    const [rx, ry] = toPage(ev.clientX, ev.clientY, g.rect);
    const s = SMOOTH[live.current.prefs.smooth] ?? 0;
    g.sx += (rx - g.sx) * (1 - s);
    g.sy += (ry - g.sy) * (1 - s);
    const pts = g.op.pts;
    const n = pts.length;
    const dist = Math.hypot(g.sx - pts[n - 3], g.sy - pts[n - 2]);
    if (dist < 0.6) return;
    let pressure = 1;
    if (g.op.brush === 'brush') {
      if (ev.pointerType === 'pen' && ev.pressure > 0) pressure = ev.pressure;
      else {
        const speed = dist / Math.max(1, ev.timeStamp - g.last);
        g.p += (clamp(1.1 - speed * 0.45, 0.25, 1) - g.p) * 0.3;
        pressure = g.p;
      }
    }
    g.last = ev.timeStamp;
    pts.push(r2(g.sx), r2(g.sy), r2(pressure));
  };

  const pickAt = (x: number, y: number) => {
    const c = colorAt(x, y);
    if (c) changePrefs({ color: c });
  };

  const startTool = (e: React.PointerEvent<HTMLDivElement>) => {
    const main = mainRef.current;
    const ctx = mainCtx();
    if (!main || !ctx) return;
    const rect = main.getBoundingClientRect();
    const [x, y] = toPage(e.clientX, e.clientY, rect);
    if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return;
    const { prefs: p, tool: t } = live.current;
    const id = e.pointerId;
    const lc = liveRef.current!;

    if (t === 'picker') {
      pickAt(x, y);
      gesture.current = { kind: 'picker', id, rect };
      return;
    }
    if (t === 'fill') {
      const op: FillOp = { kind: 'fill', mode: p.fillMode, x: r2(x), y: r2(y), x2: r2(x), y2: r2(y), color: p.color, color2: p.color2 };
      const region = fillRegion(ctx, op);
      if (!region) return;
      const { scratch, mask } = w();
      maskCanvas(region, mask);
      if (op.mode === 'solid') {
        paintRegion(ctx, op, region, scratch, mask);
        pushOp(op);
        playSound('drop', live.current.settings);
        return;
      }
      lc.style.opacity = '1';
      lc.style.mixBlendMode = 'normal';
      gesture.current = { kind: 'fill', id, op, rect, region };
      scheduleLive();
      return;
    }
    if (t === 'shape') {
      const op: ShapeOp = { kind: 'shape', shape: p.shape, filled: p.shapeFilled && p.shape !== 'line', color: p.color, size: p.size, alpha: p.shapeAlpha, sym: p.sym, x0: r2(x), y0: r2(y), x1: r2(x), y1: r2(y) };
      lc.style.opacity = String(op.alpha);
      lc.style.mixBlendMode = 'normal';
      gesture.current = { kind: 'shape', id, op, rect };
      scheduleLive();
      return;
    }
    const eraser = t === 'eraser';
    const brush = p.brush;
    const op: StrokeOp = {
      kind: 'stroke',
      brush: eraser ? 'eraser' : brush,
      color: p.color,
      color2: p.color2,
      rainbow: p.rainbow,
      size: eraser ? p.eraser : Math.min(p.size, brushMeta(brush).max),
      alpha: eraser ? p.eraserAlpha : alphaOf(p, brush),
      sym: p.sym,
      seed: Math.floor(Math.random() * 2 ** 31),
      pts: [r2(x), r2(y), e.pointerType === 'pen' && e.pressure > 0 ? r2(e.pressure) : 0.6],
    };
    if (eraser) {
      const b = w().backup.getContext('2d', { willReadFrequently: true })!;
      b.setTransform(1, 0, 0, 1, 0, 0);
      b.clearRect(0, 0, PX, PX);
      b.drawImage(main, 0, 0);
    } else {
      lc.style.opacity = String(op.alpha);
      lc.style.mixBlendMode = brush === 'highlighter' ? 'multiply' : 'normal';
    }
    gesture.current = { kind: 'stroke', id, op, rect, sx: x, sy: y, last: e.timeStamp, p: 0.6 };
    scheduleLive();
  };

  const finish = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = { kind: 'none' };
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = 0;
    const ctx = mainCtx();
    if (!ctx) return;
    const { scratch, mask } = w();
    if (g.kind === 'stroke') {
      // The line ends where the pointer let go, even with steadying on
      const [x, y] = toPage(e.clientX, e.clientY, g.rect);
      const pts = g.op.pts;
      const n = pts.length;
      if (SMOOTH[live.current.prefs.smooth] && Math.hypot(x - pts[n - 3], y - pts[n - 2]) > 0.6 && x >= -20 && y >= -20 && x <= SIZE + 20 && y <= SIZE + 20)
        pts.push(r2(x), r2(y), pts[n - 1]);
      if (g.op.brush === 'eraser') {
        gesture.current = g;
        renderLive();
        gesture.current = { kind: 'none' };
      } else {
        applyOp(ctx, g.op, scratch, mask);
        clearLive();
      }
      pushOp(g.op);
    } else if (g.kind === 'shape') {
      clearLive();
      if (g.op.shape !== 'line' && (Math.abs(g.op.x1 - g.op.x0) < 1 || Math.abs(g.op.y1 - g.op.y0) < 1)) return;
      applyOp(ctx, g.op, scratch, mask);
      pushOp(g.op);
    } else if (g.kind === 'fill') {
      clearLive();
      paintRegion(ctx, g.op, g.region, scratch, mask);
      pushOp(g.op);
      playSound('drop', live.current.settings);
    } else if (g.kind === 'picker') {
      const c = live.current.prefs.color;
      changePrefs({ recent: [c, ...live.current.prefs.recent.filter((r) => r.toLowerCase() !== c.toLowerCase())].slice(0, 7) });
      setTool(prevTool.current === 'picker' ? 'brush' : prevTool.current);
    }
  };

  // ───────── pointer handlers on the paper ─────────

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!live.current.enabled) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (live.current.sheet) {
      // A tap outside the open sheet closes it
      setSheet(null);
      gesture.current = { kind: 'wait' };
      return;
    }
    const g = gesture.current;
    if (pointers.current.size >= 2) {
      if (pointers.current.size === 2 && g.kind !== 'pan') {
        cancelGesture();
        const [a, b] = [...pointers.current.values()];
        const [cx, cy] = local((a.x + b.x) / 2, (a.y + b.y) / 2);
        const v = view.current;
        gesture.current = { kind: 'pinch', d0: Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)), cx, cy, z0: v.z, tx0: v.tx, ty0: v.ty };
      }
      return;
    }
    if (g.kind !== 'none') return;
    if ((e.pointerType === 'mouse' && e.button === 1) || spaceHeld.current) {
      e.preventDefault();
      gesture.current = { kind: 'pan', id: e.pointerId, x: e.clientX, y: e.clientY, tx: view.current.tx, ty: view.current.ty };
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startTool(e);
  };

  const moveRing = (e: React.PointerEvent<HTMLDivElement>) => {
    const ring = ringRef.current;
    const main = mainRef.current;
    if (!ring || !main) return;
    const { tool: t, prefs: p } = live.current;
    const show = e.pointerType !== 'touch' && (t === 'brush' || t === 'eraser' || t === 'shape') && gesture.current.kind !== 'pan' && !spaceHeld.current;
    if (!show) {
      ring.style.display = 'none';
      return;
    }
    const [x, y] = toPage(e.clientX, e.clientY, main.getBoundingClientRect());
    const size = t === 'eraser' ? p.eraser : Math.min(p.size, brushMeta(p.brush).max);
    ring.style.display = 'block';
    ring.style.left = `${(x / SIZE) * 100}%`;
    ring.style.top = `${(y / SIZE) * 100}%`;
    ring.style.width = ring.style.height = `${(Math.max(2, size) / SIZE) * 100}%`;
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moveRing(e);
    const g = gesture.current;
    if (g.kind === 'pinch') {
      const pts = [...pointers.current.values()];
      if (pts.length < 2) return;
      const [a, b] = pts;
      const [mx, my] = local((a.x + b.x) / 2, (a.y + b.y) / 2);
      const z = clamp((g.z0 * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0, 1, MAX_ZOOM);
      // Keep the spot that was under the fingers under the fingers
      const px = (g.cx - g.tx0) / g.z0;
      const py = (g.cy - g.ty0) / g.z0;
      view.current = { z, tx: mx - px * z, ty: my - py * z };
      clampView();
      applyView();
      return;
    }
    if (g.kind === 'pan' && g.id === e.pointerId) {
      view.current.tx = g.tx + e.clientX - g.x;
      view.current.ty = g.ty + e.clientY - g.y;
      clampView();
      applyView();
      return;
    }
    if (!('id' in g) || g.id !== e.pointerId) return;
    if (g.kind === 'stroke') {
      const list = e.nativeEvent.getCoalescedEvents?.() ?? [];
      for (const ev of list.length ? list : [e.nativeEvent]) addPoint(g, ev);
      scheduleLive();
    } else if (g.kind === 'shape') {
      let [x, y] = toPage(e.clientX, e.clientY, g.rect);
      if (e.shiftKey) {
        const dx = x - g.op.x0;
        const dy = y - g.op.y0;
        if (g.op.shape === 'line') {
          const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(dx, dy);
          x = g.op.x0 + Math.cos(a) * len;
          y = g.op.y0 + Math.sin(a) * len;
        } else {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          x = g.op.x0 + Math.sign(dx || 1) * m;
          y = g.op.y0 + Math.sign(dy || 1) * m;
        }
      }
      g.op.x1 = r2(x);
      g.op.y1 = r2(y);
      scheduleLive();
    } else if (g.kind === 'fill') {
      const [x, y] = toPage(e.clientX, e.clientY, g.rect);
      g.op.x2 = r2(x);
      g.op.y2 = r2(y);
      scheduleLive();
    } else if (g.kind === 'picker') {
      const [x, y] = toPage(e.clientX, e.clientY, g.rect);
      pickAt(clamp(x, 0, SIZE - 1), clamp(y, 0, SIZE - 1));
    }
  };

  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g.kind === 'pinch' || g.kind === 'wait') {
      if (!pointers.current.size) gesture.current = { kind: 'none' };
      else if (g.kind === 'pinch' && pointers.current.size < 2) gesture.current = { kind: 'wait' };
      return;
    }
    if (g.kind === 'pan') {
      if (g.id === e.pointerId) gesture.current = { kind: 'none' };
      return;
    }
    if (!('id' in g) || g.id !== e.pointerId) return;
    finish(e);
  };

  // Wheel and trackpad pinch zoom (needs a non-passive listener to keep the page still)
  useEffect(() => {
    const p = paperRef.current;
    if (!p) return;
    const onWheel = (e: WheelEvent) => {
      if (!live.current.enabled) return;
      e.preventDefault();
      const [cx, cy] = local(e.clientX, e.clientY);
      zoomAt(view.current.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), cx, cy);
    };
    p.addEventListener('wheel', onWheel, { passive: false });
    return () => p.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keys: Ctrl+Z / Ctrl+Y, tool letters, [ ] size, space to pan, + − 0 zoom
  const keys = useRef({ undo, redo, zoomBy, resetView });
  keys.current = { undo, redo, zoomBy, resetView };
  useEffect(() => {
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');
    const onDown = (e: KeyboardEvent) => {
      if (!live.current.enabled || typing(e.target)) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (k === 'z') {
          e.preventDefault();
          if (e.shiftKey) keys.current.redo();
          else keys.current.undo();
        } else if (k === 'y') {
          e.preventDefault();
          keys.current.redo();
        }
        return;
      }
      if (e.altKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!spaceHeld.current) {
          spaceHeld.current = true;
          setPanning(true);
        }
        return;
      }
      const tools: Record<string, ToolId> = { b: 'brush', e: 'eraser', g: 'fill', u: 'shape', i: 'picker' };
      if (tools[k]) {
        if (tools[k] === 'picker') prevTool.current = live.current.tool;
        setTool(tools[k]);
      } else if (k === '[' || k === ']') {
        const p = live.current.prefs;
        const erasing = live.current.tool === 'eraser';
        const cur = erasing ? p.eraser : p.size;
        const next = k === ']' ? (SIZE_STEPS.find((s) => s > cur) ?? 100) : ([...SIZE_STEPS].reverse().find((s) => s < cur) ?? 1);
        changePrefs(erasing ? { eraser: next } : { size: next });
      } else if (k === '=' || k === '+') keys.current.zoomBy(1.25);
      else if (k === '-') keys.current.zoomBy(0.8);
      else if (k === '0') keys.current.resetView();
    };
    const onUpKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && spaceHeld.current) {
        e.preventDefault();
        spaceHeld.current = false;
        setPanning(false);
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUpKey);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUpKey);
    };
  }, [changePrefs]);

  // Background canvas (FREE only)
  useEffect(() => {
    const c = bgRef.current?.getContext('2d', { willReadFrequently: true });
    if (c) renderBg(c, bg);
  }, [bg, free]);

  // Keep the view inside the paper when the board is resized
  useEffect(() => {
    const p = paperRef.current;
    if (!p || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      clampView();
      applyView();
    });
    ro.observe(p);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!enabled) setSheet(null);
  }, [enabled]);

  useEffect(() => {
    const label = tool === 'brush' ? brushMeta(prefs.brush).label : { eraser: '지우개', fill: '채우기', shape: '도형', picker: '스포이트' }[tool];
    onStatus?.({ tool: label, zoom });
  }, [tool, prefs.brush, zoom, onStatus]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const setBg = (next: Bg) => {
    setBgState(next);
    live.current.onEdit?.();
  };

  useImperativeHandle(ref, () => ({
    canvas: () => mainRef.current,
    reset: () => {
      cancelGesture();
      pointers.current.clear();
      hist.current = { ops: [], redo: [], baked: false };
      const base = w().base.getContext('2d', { willReadFrequently: true })!;
      base.setTransform(1, 0, 0, 1, 0, 0);
      base.clearRect(0, 0, PX, PX);
      redraw();
      sync();
      setSheet(null);
      resetView();
    },
    hasInk: () => hist.current.ops.length > 0 || hist.current.baked,
    openSheet: (s) => {
      setColorFor({ target: 'main', back: null });
      setSheet((cur) => (cur === s ? null : s));
    },
    exportPng: async () => {
      const main = mainRef.current;
      if (!main) return null;
      const out = document.createElement('canvas');
      out.width = out.height = PX;
      const g = out.getContext('2d')!;
      if (live.current.free && bgRef.current) g.drawImage(bgRef.current, 0, 0);
      else {
        g.fillStyle = '#ffffff';
        g.fillRect(0, 0, PX, PX);
      }
      g.drawImage(main, 0, 0);
      return toBlob(out);
    },
    drawingPng: async () => (mainRef.current ? toBlob(mainRef.current) : null),
    load: async (image) => {
      const url = URL.createObjectURL(image);
      try {
        const img = new Image();
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('image'));
          img.src = url;
        });
        const base = w().base.getContext('2d', { willReadFrequently: true })!;
        base.setTransform(1, 0, 0, 1, 0, 0);
        base.clearRect(0, 0, PX, PX);
        base.drawImage(img, 0, 0, PX, PX);
        hist.current = { ops: [], redo: [], baked: true };
        redraw();
        sync();
      } catch {
        // a broken save: start on a blank page
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    bg: () => live.current.bg,
    setBg,
  }));

  // ───────── toolbar actions ─────────

  const toggleSheet = (s: SheetId) => setSheet((cur) => (cur === s ? null : s));
  const chooseTool = (t: ToolId, sheetId?: SheetId) => {
    if (tool === t && sheetId) toggleSheet(sheetId);
    else {
      if (t === 'picker') prevTool.current = tool;
      setTool(t);
      setSheet(null);
    }
  };
  const openColors = (target: ColorTarget, back: SheetId | null) => {
    setColorFor({ target, back });
    setSheet('color');
  };
  const colorValue = colorFor.target === 'main' ? prefs.color : colorFor.target === 'second' ? prefs.color2 : colorFor.target === 'bg1' ? bg.c1 : bg.c2;
  const setColorValue = (c: string, remember: boolean) => {
    if (colorFor.target === 'main') {
      changePrefs(remember ? { color: c, recent: [c, ...prefs.recent.filter((r) => r.toLowerCase() !== c.toLowerCase())].slice(0, 7) } : { color: c });
      if (tool === 'eraser' || tool === 'picker') setTool('brush');
    } else if (colorFor.target === 'second') changePrefs({ color2: c });
    else if (colorFor.target === 'bg1') setBg({ ...bg, c1: c });
    else setBg({ ...bg, c2: c });
  };
  const rememberMain = () => {
    if (colorFor.target !== 'main') return;
    const c = prefs.color;
    if (!prefs.recent.some((r) => r.toLowerCase() === c.toLowerCase())) changePrefs({ recent: [c, ...prefs.recent].slice(0, 7) });
  };
  const closeSheet = () => {
    if (sheet === 'color') rememberMain();
    if (sheet === 'color' && colorFor.back) {
      setSheet(colorFor.back);
      setColorFor({ target: 'main', back: null });
    } else setSheet(null);
  };

  const curSize = tool === 'eraser' ? prefs.eraser : Math.min(prefs.size, tool === 'brush' ? brushMeta(prefs.brush).max : 100);
  const stepSize = (dir: 1 | -1) => {
    const max = tool === 'brush' ? brushMeta(prefs.brush).max : 100;
    const next = dir > 0 ? (SIZE_STEPS.find((s) => s > curSize) ?? max) : ([...SIZE_STEPS].reverse().find((s) => s < curSize) ?? 1);
    changePrefs(tool === 'eraser' ? { eraser: Math.min(100, next) } : { size: Math.min(max, next) });
  };

  const BrushIcon = BRUSH_ICON[prefs.brush];
  const ShapeIcon = SHAPE_ICON[prefs.shape];
  const FillIcon = prefs.fillMode === 'solid' ? PaintBucket : Blend;
  const iconCls = 'h-[4.6cqw] w-[4.6cqw]';
  const toolBtn = (on: boolean) =>
    `relative grid h-full w-[9.5cqw] shrink-0 place-items-center rounded-[2.5cqw] border border-line disabled:opacity-40 ${on ? 'bg-grape text-white' : 'bg-surface text-ink'}`;
  const corner = <span className="absolute bottom-[0.7cqw] right-[0.7cqw] h-[1.3cqw] w-[1.3cqw] bg-current opacity-60 [clip-path:polygon(100%_0,100%_100%,0_100%)]" aria-hidden="true" />;

  const sheetTitle: Record<SheetId, string> = {
    color: colorFor.target === 'second' ? '끝 색' : colorFor.target === 'bg1' ? '배경 색' : colorFor.target === 'bg2' ? '배경 둘째 색' : '색',
    brush: '붓',
    eraser: '지우개',
    fill: '채우기',
    shape: '도형',
    more: '더 보기',
    bg: '배경',
  };

  const paperBg = free && bg.kind === 'clear' ? { background: 'repeating-conic-gradient(#e4e4e4 0% 25%, #ffffff 0% 50%) 0 0 / 5% 5%' } : undefined;

  return (
    <>
      {/* Paper */}
      <div
        ref={paperRef}
        className={`absolute left-[5%] top-[13.5%] aspect-square w-[90%] touch-none select-none overflow-hidden rounded-[4cqw] border border-line bg-white ${
          panning ? 'cursor-grab' : tool === 'fill' ? 'cursor-cell' : 'cursor-crosshair'
        }`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => ringRef.current && (ringRef.current.style.display = 'none')}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div ref={stageRef} className="absolute inset-0 origin-top-left [--z:1]" style={paperBg}>
          {free && <canvas ref={bgRef} width={PX} height={PX} className="absolute inset-0 h-full w-full" aria-hidden="true" />}
          <canvas ref={mainRef} width={PX} height={PX} aria-label="그림판" className="absolute inset-0 h-full w-full" />
          <canvas ref={liveRef} width={PX} height={PX} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
          {prefs.grid && (
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage: 'linear-gradient(to right, rgba(70, 80, 120, 0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(70, 80, 120, 0.22) 1px, transparent 1px)',
                backgroundSize: '6.25% 6.25%',
              }}
              aria-hidden="true"
            />
          )}
          {prefs.sym !== 'none' && (
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              {(prefs.sym === 'x' || prefs.sym === 'xy' || prefs.sym === 'radial') && <span className="absolute inset-y-0 left-1/2 border-l border-dashed border-grape/50" />}
              {(prefs.sym === 'y' || prefs.sym === 'xy' || prefs.sym === 'radial') && <span className="absolute inset-x-0 top-1/2 border-t border-dashed border-grape/50" />}
            </div>
          )}
          <div
            ref={ringRef}
            className="pointer-events-none absolute hidden -translate-x-1/2 -translate-y-1/2 rounded-full"
            style={{ boxShadow: '0 0 0 calc(1px / var(--z)) rgba(255,255,255,0.9), 0 0 0 calc(2px / var(--z)) rgba(30,30,30,0.6)' }}
            aria-hidden="true"
          />
        </div>
        {zoom > 100 && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={resetView}
            className="absolute left-[2cqw] top-[2cqw] rounded-md border border-line bg-surface/95 px-2 py-1 text-[11px] font-bold tabular-nums text-ink-2 shadow-sm"
          >
            {zoom}% · 맞춤
          </button>
        )}
      </div>

      {/* Colours and size */}
      <div className="absolute inset-x-[4%] top-[81%] flex h-[7%] items-center gap-[1.2cqw]">
        <button
          type="button"
          onClick={() => (sheet === 'color' ? closeSheet() : openColors('main', null))}
          aria-label="색 고르기"
          aria-expanded={sheet === 'color'}
          className="relative grid aspect-square h-full shrink-0 place-items-center rounded-[2.5cqw] border border-line"
          style={{ background: prefs.color, color: lightness(prefs.color) > 0.6 ? '#2b2b2b' : '#ffffff' }}
        >
          <Palette className="h-[4.4cqw] w-[4.4cqw]" strokeWidth={2.4} />
        </button>
        <div className="flex h-full min-w-0 flex-1 items-center justify-between" role="group" aria-label="최근 색">
          {prefs.recent.map((c) => {
            const on = c.toLowerCase() === prefs.color.toLowerCase() && tool !== 'eraser';
            return (
              <button
                key={c}
                type="button"
                onClick={() => {
                  changePrefs({ color: c });
                  if (tool === 'eraser' || tool === 'picker') setTool('brush');
                }}
                aria-label={PALETTE.find(([p]) => p === c)?.[1] ?? c}
                aria-pressed={on}
                className={`aspect-square h-[72%] rounded-full border border-line transition-transform ${on ? 'scale-110 ring-2 ring-ink ring-offset-1 ring-offset-grape-soft' : ''}`}
                style={{ background: c }}
              />
            );
          })}
        </div>
        <span className="flex h-full shrink-0 items-center rounded-[2.5cqw] border border-line bg-surface">
          <button type="button" className="grid h-full w-[5.5cqw] place-items-center" onClick={() => stepSize(-1)} aria-label="가늘게">
            <Minus className="h-[3.4cqw] w-[3.4cqw]" strokeWidth={3} />
          </button>
          <span className="w-[6cqw] text-center font-display text-[3.4cqw] tabular-nums" aria-label={`굵기 ${curSize}`}>
            {curSize}
          </span>
          <button type="button" className="grid h-full w-[5.5cqw] place-items-center" onClick={() => stepSize(1)} aria-label="굵게">
            <Plus className="h-[3.4cqw] w-[3.4cqw]" strokeWidth={3} />
          </button>
        </span>
      </div>

      {/* Tools */}
      <div className="absolute inset-x-[4%] top-[89.5%] flex h-[8%] items-center justify-between gap-[1cqw]" role="toolbar" aria-label="그리기 도구">
        <button type="button" className={toolBtn(tool === 'brush')} onClick={() => chooseTool('brush', 'brush')} aria-pressed={tool === 'brush'} aria-label={`붓: ${brushMeta(prefs.brush).label}`} title="붓 (B)">
          <BrushIcon className={iconCls} strokeWidth={2.4} />
          {corner}
        </button>
        <button type="button" className={toolBtn(tool === 'eraser')} onClick={() => chooseTool('eraser', 'eraser')} aria-pressed={tool === 'eraser'} aria-label="지우개" title="지우개 (E)">
          <Eraser className={iconCls} strokeWidth={2.4} />
          {corner}
        </button>
        <button type="button" className={toolBtn(tool === 'fill')} onClick={() => chooseTool('fill', 'fill')} aria-pressed={tool === 'fill'} aria-label="채우기" title="채우기 (G)">
          <FillIcon className={iconCls} strokeWidth={2.4} />
          {corner}
        </button>
        <button type="button" className={toolBtn(tool === 'shape')} onClick={() => chooseTool('shape', 'shape')} aria-pressed={tool === 'shape'} aria-label="도형" title="도형 (U)">
          <ShapeIcon className={iconCls} strokeWidth={2.4} />
          {corner}
        </button>
        <button type="button" className={toolBtn(tool === 'picker')} onClick={() => chooseTool('picker')} aria-pressed={tool === 'picker'} aria-label="스포이트" title="스포이트 (I)">
          <Pipette className={iconCls} strokeWidth={2.4} />
        </button>
        <button type="button" className={toolBtn(false)} onClick={undo} disabled={!canUndo} aria-label="되돌리기" title="되돌리기 (Ctrl+Z)">
          <Undo2 className={iconCls} strokeWidth={2.4} />
        </button>
        <button type="button" className={toolBtn(false)} onClick={redo} disabled={!canRedo} aria-label="다시 하기" title="다시 하기 (Ctrl+Y)">
          <Redo2 className={iconCls} strokeWidth={2.4} />
        </button>
        <button type="button" className={toolBtn(sheet === 'more')} onClick={() => toggleSheet('more')} aria-label="더 보기" aria-expanded={sheet === 'more'}>
          <Ellipsis className={iconCls} strokeWidth={2.4} />
        </button>
      </div>

      {/* Option sheets: over the paper, above the colour row */}
      {sheet && (
        <div className="absolute inset-x-[4%] bottom-[20%] z-10 flex max-h-[67%] flex-col overflow-hidden rounded-[3cqw] border border-line bg-surface shadow-pop animate-pop-in" role="dialog" aria-label={sheetTitle[sheet]}>
          <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
            {sheet === 'color' && colorFor.back && (
              <button type="button" onClick={closeSheet} className="grid h-8 w-8 place-items-center rounded-md hover:bg-surface-2" aria-label="돌아가기">
                <ChevronLeft className="h-5 w-5" />
              </button>
            )}
            <p className="flex-1 px-1 font-display text-base">{sheetTitle[sheet]}</p>
            <button type="button" onClick={() => (sheet === 'color' && colorFor.back ? (rememberMain(), setSheet(null), setColorFor({ target: 'main', back: null })) : closeSheet())} className="grid h-8 w-8 place-items-center rounded-md hover:bg-surface-2" aria-label="닫기">
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="space-y-3 overflow-y-auto p-3">
            {sheet === 'color' && (
              <>
                <div className="flex border-b border-line" role="tablist">
                  {(
                    [
                      ['palette', '팔레트'],
                      ['custom', '직접 고르기'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={colorTab === id}
                      onClick={() => setColorTab(id)}
                      className={`-mb-px flex-1 border-b-2 pb-1.5 text-sm font-bold ${colorTab === id ? 'border-grape-deep text-ink' : 'border-transparent text-ink-3'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {colorTab === 'palette' ? (
                  <SwatchGrid
                    colors={colorFor.target === 'bg1' || colorFor.target === 'bg2' ? [...BG_SWATCHES, ...PALETTE] : PALETTE}
                    value={colorValue}
                    columns={12}
                    onPick={(c) => setColorValue(c, true)}
                  />
                ) : (
                  <HsvPicker value={colorValue} onChange={(c) => setColorValue(c, false)} onDone={rememberMain} />
                )}
              </>
            )}

            {sheet === 'brush' && (
              <>
                <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="붓 종류">
                  {BRUSHES.map((b) => {
                    const Icon = BRUSH_ICON[b.id];
                    const on = prefs.brush === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => changePrefs({ brush: b.id })}
                        className={`flex h-14 flex-col items-center justify-center gap-0.5 rounded-lg border text-[11px] font-bold ${on ? 'border-grape-deep bg-grape-soft text-ink' : 'border-line bg-surface-2 text-ink-2'}`}
                      >
                        <Icon className="h-5 w-5" strokeWidth={2.2} />
                        {b.label}
                      </button>
                    );
                  })}
                </div>
                <Slider label="굵기" value={Math.min(prefs.size, brushMeta(prefs.brush).max)} min={1} max={brushMeta(prefs.brush).max} onChange={(v) => changePrefs({ size: v })} />
                <Slider
                  label="진하기"
                  value={Math.round(alphaOf(prefs, prefs.brush) * 100)}
                  min={5}
                  max={100}
                  shown={`${Math.round(alphaOf(prefs, prefs.brush) * 100)}%`}
                  onChange={(v) => changePrefs({ alphas: { ...prefs.alphas, [prefs.brush]: v / 100 } })}
                />
                <Seg<number>
                  label="손떨림 보정"
                  value={prefs.smooth}
                  options={[
                    [0, '끔'],
                    [1, '약하게'],
                    [2, '보통'],
                    [3, '강하게'],
                  ]}
                  onChange={(v) => changePrefs({ smooth: v })}
                />
                {prefs.brush === 'gradient' && (
                  <>
                    <Seg<'two' | 'rainbow'>
                      label="그라데이션"
                      value={prefs.rainbow ? 'rainbow' : 'two'}
                      options={[
                        ['two', '두 색'],
                        ['rainbow', '무지개'],
                      ]}
                      onChange={(v) => changePrefs({ rainbow: v === 'rainbow' })}
                    />
                    {!prefs.rainbow && (
                      <div className="flex gap-2">
                        <ColorChip label="시작 색" color={prefs.color} onClick={() => openColors('main', 'brush')} />
                        <ColorChip label="끝 색" color={prefs.color2} onClick={() => openColors('second', 'brush')} />
                      </div>
                    )}
                  </>
                )}
                {prefs.brush === 'brush' && <p className="text-[11px] text-ink-3">빠르게 그으면 가늘게, 천천히 그으면 굵게 나와요. 펜슬은 누르는 힘을 따라가요.</p>}
              </>
            )}

            {sheet === 'eraser' && (
              <>
                <Slider label="굵기" value={prefs.eraser} min={1} max={100} onChange={(v) => changePrefs({ eraser: v })} />
                <Slider label="세기" value={Math.round(prefs.eraserAlpha * 100)} min={10} max={100} shown={`${Math.round(prefs.eraserAlpha * 100)}%`} onChange={(v) => changePrefs({ eraserAlpha: v / 100 })} />
                <p className="text-[11px] text-ink-3">세기를 낮추면 살살 지워져서 흐리게 만들 수 있어요.</p>
                <button type="button" className="btn btn-sm w-full" onClick={clearPage} disabled={!canUndo && !hist.current.baked}>
                  전부 지우기
                </button>
              </>
            )}

            {sheet === 'fill' && (
              <>
                <Seg<FillMode>
                  label="채우는 방법"
                  value={prefs.fillMode}
                  options={[
                    ['solid', '한 색'],
                    ['linear', '줄 그라데이션'],
                    ['radial', '원 그라데이션'],
                  ]}
                  onChange={(v) => changePrefs({ fillMode: v })}
                />
                {prefs.fillMode !== 'solid' && (
                  <>
                    <div className="flex items-center gap-2">
                      <ColorChip label="시작 색" color={prefs.color} onClick={() => openColors('main', 'fill')} />
                      <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-2" aria-label="두 색 바꾸기" onClick={() => changePrefs({ color: prefs.color2, color2: prefs.color })}>
                        <ArrowLeftRight className="h-4 w-4" />
                      </button>
                      <ColorChip label="끝 색" color={prefs.color2} onClick={() => openColors('second', 'fill')} />
                    </div>
                    <div className="h-4 rounded border border-line" style={{ background: `linear-gradient(to right, ${prefs.color}, ${prefs.color2})` }} aria-hidden="true" />
                    <p className="text-[11px] text-ink-3">칠할 곳을 누른 채 끌면 그 방향으로 색이 바뀌어요. 그냥 누르면 위에서 아래로 바뀌어요.</p>
                  </>
                )}
              </>
            )}

            {sheet === 'shape' && (
              <>
                <Seg<ShapeId>
                  label="모양"
                  value={prefs.shape}
                  options={[
                    ['line', '직선'],
                    ['rect', '네모'],
                    ['ellipse', '동그라미'],
                  ]}
                  onChange={(v) => changePrefs({ shape: v })}
                />
                {prefs.shape !== 'line' && (
                  <Seg<'line' | 'fill'>
                    label="그리기"
                    value={prefs.shapeFilled ? 'fill' : 'line'}
                    options={[
                      ['line', '테두리만'],
                      ['fill', '속까지 채우기'],
                    ]}
                    onChange={(v) => changePrefs({ shapeFilled: v === 'fill' })}
                  />
                )}
                <Slider label="선 굵기" value={prefs.size} min={1} max={100} onChange={(v) => changePrefs({ size: v })} />
                <Slider label="진하기" value={Math.round(prefs.shapeAlpha * 100)} min={5} max={100} shown={`${Math.round(prefs.shapeAlpha * 100)}%`} onChange={(v) => changePrefs({ shapeAlpha: v / 100 })} />
                <p className="text-[11px] text-ink-3">누른 채 끌어서 그려요. 키보드 Shift를 누르고 있으면 정사각형 · 정원 · 45° 선이 돼요.</p>
              </>
            )}

            {sheet === 'more' && (
              <>
                <Seg<Sym>
                  label="대칭 그리기"
                  value={prefs.sym}
                  options={[
                    ['none', '없음'],
                    ['x', '좌우'],
                    ['y', '위아래'],
                    ['xy', '네 방향'],
                    ['radial', '만화경'],
                  ]}
                  onChange={(v) => changePrefs({ sym: v })}
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink-2">격자 보기 (그림에는 안 들어가요)</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={prefs.grid}
                    aria-label="격자 보기"
                    onClick={() => changePrefs({ grid: !prefs.grid })}
                    className={`relative h-6 w-11 shrink-0 rounded-full border border-line transition-colors ${prefs.grid ? 'bg-grape-deep' : 'bg-surface-3'}`}
                  >
                    <span className={`absolute top-0.5 h-[18px] w-[18px] rounded-full bg-white shadow transition-[left] ${prefs.grid ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </div>
                <div>
                  <p className="mb-1 text-xs font-bold text-ink-2">확대</p>
                  <div className="flex items-center gap-1.5">
                    <button type="button" className="btn btn-sm btn-icon" onClick={() => zoomBy(0.8)} aria-label="작게 보기" disabled={zoom <= 100}>
                      <Minus className="h-4 w-4" strokeWidth={3} />
                    </button>
                    <span className="w-14 text-center font-display text-base tabular-nums">{zoom}%</span>
                    <button type="button" className="btn btn-sm btn-icon" onClick={() => zoomBy(1.25)} aria-label="크게 보기" disabled={zoom >= MAX_ZOOM * 100}>
                      <Plus className="h-4 w-4" strokeWidth={3} />
                    </button>
                    <button type="button" className="btn btn-sm ml-auto" onClick={resetView} disabled={zoom <= 100}>
                      맞춤
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-ink-3">두 손가락으로 벌리거나 마우스 휠로도 확대돼요. 확대한 뒤에는 두 손가락이나 스페이스 + 끌기로 옮겨요.</p>
                </div>
                <button type="button" className="btn btn-sm w-full" onClick={clearPage} disabled={!canUndo && !hist.current.baked}>
                  전부 지우기
                </button>
                <p className="hidden text-[11px] text-ink-3 sm:block">단축키: B 붓 · E 지우개 · G 채우기 · U 도형 · I 스포이트 · [ ] 굵기 · Ctrl+Z / Ctrl+Y</p>
              </>
            )}

            {sheet === 'bg' && (
              <>
                <Seg<Bg['kind']>
                  label="배경 종류"
                  value={bg.kind}
                  options={[
                    ['solid', '한 색'],
                    ['linear', '그라데이션'],
                    ['radial', '원형'],
                    ['clear', '투명'],
                  ]}
                  onChange={(v) => setBg({ ...bg, kind: v })}
                />
                {bg.kind !== 'clear' && (
                  <>
                    <div>
                      <p className="mb-1 text-xs font-bold text-ink-2">{bg.kind === 'solid' ? '배경 색' : '첫째 색'}</p>
                      <SwatchGrid colors={BG_SWATCHES} value={bg.c1} columns={12} onPick={(c) => setBg({ ...bg, c1: c })} />
                      <div className="mt-1.5 flex">
                        <ColorChip label="다른 색 고르기" color={bg.c1} onClick={() => openColors('bg1', 'bg')} />
                      </div>
                    </div>
                    {bg.kind !== 'solid' && (
                      <div>
                        <p className="mb-1 text-xs font-bold text-ink-2">둘째 색</p>
                        <SwatchGrid colors={BG_SWATCHES} value={bg.c2} columns={12} onPick={(c) => setBg({ ...bg, c2: c })} />
                        <div className="mt-1.5 flex gap-2">
                          <ColorChip label="다른 색 고르기" color={bg.c2} onClick={() => openColors('bg2', 'bg')} />
                          <button type="button" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-line bg-surface-2" aria-label="두 색 바꾸기" onClick={() => setBg({ ...bg, c1: bg.c2, c2: bg.c1 })}>
                            <ArrowLeftRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    )}
                    {bg.kind === 'linear' && (
                      <Seg<Bg['dir']>
                        label="방향"
                        value={bg.dir}
                        options={[
                          ['down', '위 → 아래'],
                          ['right', '왼 → 오른'],
                          ['diag', '대각선'],
                        ]}
                        onChange={(v) => setBg({ ...bg, dir: v })}
                      />
                    )}
                  </>
                )}
                <Seg<Bg['pattern']>
                  label="무늬"
                  value={bg.pattern}
                  options={[
                    ['none', '없음'],
                    ['grid', '모눈'],
                    ['lines', '줄'],
                    ['dots', '점'],
                  ]}
                  onChange={(v) => setBg({ ...bg, pattern: v })}
                />
                <p className="text-[11px] text-ink-3">배경은 지우개로 지워지지 않아요. 투명으로 저장하면 그림만 남은 PNG가 돼요.</p>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
});
Studio.displayName = 'Studio';

