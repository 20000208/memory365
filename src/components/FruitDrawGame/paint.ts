// 과일 그리기 painting: brushes, shapes, fills and backgrounds.
// Ops are kept in logical units (a SIZE×SIZE page) and drawn on a Q× canvas, so lines stay
// sharp when zoomed in and the 싱크율 doesn't depend on the screen.

export const SIZE = 480;
export const Q = 2;
export const PX = SIZE * Q;

export type BrushId = 'pen' | 'brush' | 'pencil' | 'marker' | 'highlighter' | 'spray' | 'crayon' | 'gradient';
export type Sym = 'none' | 'x' | 'y' | 'xy' | 'radial';
export type ShapeId = 'line' | 'rect' | 'ellipse';
export type FillMode = 'solid' | 'linear' | 'radial';

export interface BrushMeta {
  id: BrushId;
  label: string;
  /** Largest size for this brush */
  max: number;
  /** Starting opacity */
  alpha: number;
}

export const BRUSHES: BrushMeta[] = [
  { id: 'pen', label: '펜', max: 100, alpha: 1 },
  { id: 'brush', label: '붓', max: 100, alpha: 1 },
  { id: 'pencil', label: '연필', max: 30, alpha: 0.9 },
  { id: 'marker', label: '마커', max: 100, alpha: 0.6 },
  { id: 'highlighter', label: '형광펜', max: 80, alpha: 0.45 },
  { id: 'spray', label: '스프레이', max: 100, alpha: 1 },
  { id: 'crayon', label: '크레용', max: 60, alpha: 1 },
  { id: 'gradient', label: '그라데이션', max: 100, alpha: 1 },
];
export const brushMeta = (id: BrushId) => BRUSHES.find((b) => b.id === id) ?? BRUSHES[0];

/** A line drawn with a brush (or the eraser). pts holds x, y, p triples; p is pressure 0–1. */
export interface StrokeOp {
  kind: 'stroke';
  brush: BrushId | 'eraser';
  color: string;
  color2: string;
  rainbow: boolean;
  size: number;
  alpha: number;
  sym: Sym;
  seed: number;
  pts: number[];
}
export interface ShapeOp {
  kind: 'shape';
  shape: ShapeId;
  filled: boolean;
  color: string;
  size: number;
  alpha: number;
  sym: Sym;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/** Paint bucket: x, y is where it was tapped; x2, y2 where a gradient drag ended */
export interface FillOp {
  kind: 'fill';
  mode: FillMode;
  x: number;
  y: number;
  x2: number;
  y2: number;
  color: string;
  color2: string;
}
export interface ClearOp {
  kind: 'clear';
}
export type Op = StrokeOp | ShapeOp | FillOp | ClearOp;

// ───────── colours ─────────

export const hexRgb = (hex: string): [number, number, number] => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1] ?? '000000';
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
};
export const rgbHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export const isHex = (s: string) => /^#[0-9a-f]{6}$/i.test(s.trim());

/** Mix two colours, t = 0 → a, 1 → b */
export function mix(a: string, b: string, t: number): string {
  const x = hexRgb(a);
  const y = hexRgb(b);
  return rgbHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
}

/** Relative lightness 0–1 (for picking a line colour that shows on a background) */
export function lightness(hex: string): number {
  const [r, g, b] = hexRgb(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function hsvToHex(h: number, s: number, v: number): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return rgbHex(f(5) * 255, f(3) * 255, f(1) * 255);
}

export function hexToHsv(hex: string): [number, number, number] {
  const [r, g, b] = hexRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

// ───────── symmetry ─────────

type M = [number, number, number, number, number, number];
const C = SIZE / 2;

/** One transform per mirrored copy (canvas setTransform order) */
export function symTransforms(sym: Sym): M[] {
  const id: M = [1, 0, 0, 1, 0, 0];
  const fx: M = [-1, 0, 0, 1, SIZE, 0];
  const fy: M = [1, 0, 0, -1, 0, SIZE];
  if (sym === 'x') return [id, fx];
  if (sym === 'y') return [id, fy];
  if (sym === 'xy') return [id, fx, fy, [-1, 0, 0, -1, SIZE, SIZE]];
  if (sym === 'radial')
    return Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3;
      const c = Math.cos(a);
      const s = Math.sin(a);
      return [c, s, -s, c, C - c * C + s * C, C - s * C - c * C] as M;
    });
  return [id];
}

const setM = (ctx: CanvasRenderingContext2D, m: M) => ctx.setTransform(Q * m[0], Q * m[1], Q * m[2], Q * m[3], Q * m[4], Q * m[5]);

// ───────── grain (pencil and crayon) ─────────

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const grainCache = new Map<string, CanvasPattern | null>();
/** A tile of holes punched out of a stroke so it looks like pencil or crayon on paper */
function grain(ctx: CanvasRenderingContext2D, kind: 'pencil' | 'crayon'): CanvasPattern | null {
  if (grainCache.has(kind)) return grainCache.get(kind)!;
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const g = c.getContext('2d')!;
  const r = rng(kind === 'pencil' ? 7 : 11);
  g.fillStyle = '#000';
  if (kind === 'pencil') {
    for (let i = 0; i < 96 * 96 * 0.3; i++) g.fillRect(Math.floor(r() * 96), Math.floor(r() * 96), 1, 1);
  } else {
    for (let i = 0; i < 520; i++) {
      g.globalAlpha = 0.6 + r() * 0.4;
      g.fillRect(Math.floor(r() * 96), Math.floor(r() * 96), 1 + Math.floor(r() * 3), 1 + Math.floor(r() * 2));
    }
  }
  const p = ctx.createPattern(c, 'repeat');
  grainCache.set(kind, p);
  return p;
}

// ───────── strokes ─────────

const triangle = (t: number) => {
  const f = t % 2;
  return f < 1 ? f : 2 - f;
};

/** Colour at a distance along a gradient-brush stroke */
function gradientColor(op: StrokeOp, dist: number): string {
  if (op.rainbow) {
    const [h] = hexToHsv(op.color);
    return `hsl(${(h + dist * 0.75) % 360} 88% 56%)`;
  }
  return mix(op.color, op.color2, triangle(dist / 220));
}

/** Smooth path through the points (quadratic curves between midpoints) */
function smoothPath(ctx: CanvasRenderingContext2D, p: number[]) {
  const n = p.length / 3;
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  if (n === 1) {
    ctx.lineTo(p[0] + 0.01, p[1]);
    return;
  }
  for (let i = 1; i < n - 1; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    ctx.quadraticCurveTo(x, y, (x + p[i * 3 + 3]) / 2, (y + p[i * 3 + 4]) / 2);
  }
  ctx.lineTo(p[(n - 1) * 3], p[(n - 1) * 3 + 1]);
}

/** Pieces between neighbouring midpoints, for brushes whose width or colour changes along the line */
function eachPiece(p: number[], fn: (x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, i: number, dist: number) => void) {
  const n = p.length / 3;
  if (n === 1) {
    fn(p[0], p[1], p[0], p[1], p[0] + 0.01, p[1], 0, 0);
    return;
  }
  let dist = 0;
  let sx = p[0];
  let sy = p[1];
  for (let i = 1; i < n; i++) {
    const x = p[i * 3];
    const y = p[i * 3 + 1];
    const last = i === n - 1;
    const ex = last ? x : (x + p[i * 3 + 3]) / 2;
    const ey = last ? y : (y + p[i * 3 + 4]) / 2;
    fn(sx, sy, last ? (sx + ex) / 2 : x, last ? (sy + ey) / 2 : y, ex, ey, i, dist);
    dist += Math.hypot(ex - sx, ey - sy);
    sx = ex;
    sy = ey;
  }
}

/** Evenly spaced spots along the line (for the spray) */
function eachSpot(p: number[], gap: number, fn: (x: number, y: number) => void) {
  const n = p.length / 3;
  fn(p[0], p[1]);
  let carry = 0;
  for (let i = 1; i < n; i++) {
    const x0 = p[i * 3 - 3];
    const y0 = p[i * 3 - 2];
    const dx = p[i * 3] - x0;
    const dy = p[i * 3 + 1] - y0;
    const len = Math.hypot(dx, dy);
    let d = gap - carry;
    while (d <= len) {
      fn(x0 + (dx * d) / len, y0 + (dy * d) / len);
      d += gap;
    }
    carry = len - (d - gap);
  }
}

function drawStrokeOnce(ctx: CanvasRenderingContext2D, op: StrokeOp) {
  const p = op.pts;
  const w = op.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = op.color;
  ctx.fillStyle = op.color;
  switch (op.brush) {
    case 'brush':
      eachPiece(p, (x0, y0, cx, cy, x1, y1, i) => {
        ctx.lineWidth = Math.max(0.5, w * (0.18 + 0.82 * (p[i * 3 + 2] ?? 1)));
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(cx, cy, x1, y1);
        ctx.stroke();
      });
      return;
    case 'gradient':
      // Short steps, each in its own colour: with long pieces the round ends showed as beads
      ctx.lineWidth = w;
      eachPiece(p, (x0, y0, cx, cy, x1, y1, _i, dist) => {
        const len = (Math.hypot(cx - x0, cy - y0) + Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x1 - x0, y1 - y0)) / 2;
        const n = Math.max(1, Math.ceil(len / 1.5));
        let px = x0;
        let py = y0;
        let d = dist;
        for (let k = 1; k <= n; k++) {
          const t = k / n;
          const u = 1 - t;
          const qx = u * u * x0 + 2 * u * t * cx + t * t * x1;
          const qy = u * u * y0 + 2 * u * t * cy + t * t * y1;
          ctx.strokeStyle = gradientColor(op, d);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(qx === px && qy === py ? qx + 0.01 : qx, qy);
          ctx.stroke();
          d += Math.hypot(qx - px, qy - py);
          px = qx;
          py = qy;
        }
      });
      return;
    case 'spray': {
      const r = rng(op.seed);
      const radius = w / 2;
      const dot = Math.max(0.5, w / 45);
      const per = Math.round(6 + w * 0.5);
      eachSpot(p, Math.max(1, w * 0.12), (x, y) => {
        for (let k = 0; k < per; k++) {
          const a = r() * Math.PI * 2;
          const d = radius * Math.sqrt(r()) * (0.4 + 0.6 * r());
          ctx.fillRect(x + Math.cos(a) * d, y + Math.sin(a) * d, dot, dot);
        }
      });
      return;
    }
    case 'highlighter':
      ctx.lineCap = 'butt';
      ctx.lineWidth = w;
      if (p.length === 3) ctx.fillRect(p[0] - w / 2, p[1] - w / 2, w, w);
      else {
        smoothPath(ctx, p);
        ctx.stroke();
      }
      return;
    default:
      ctx.lineWidth = w;
      smoothPath(ctx, p);
      ctx.stroke();
  }
}

/** The stroke at full strength (opacity and blending happen when it's laid on the page) */
export function renderStroke(ctx: CanvasRenderingContext2D, op: StrokeOp) {
  ctx.save();
  for (const m of symTransforms(op.sym)) {
    setM(ctx, m);
    drawStrokeOnce(ctx, op);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (op.brush === 'pencil' || op.brush === 'crayon') {
    const g = grain(ctx, op.brush);
    if (g) {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
  }
  ctx.restore();
}

export function renderShape(ctx: CanvasRenderingContext2D, op: ShapeOp) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = op.size;
  ctx.strokeStyle = op.color;
  ctx.fillStyle = op.color;
  for (const m of symTransforms(op.sym)) {
    setM(ctx, m);
    ctx.beginPath();
    if (op.shape === 'line') {
      ctx.moveTo(op.x0, op.y0);
      ctx.lineTo(op.x1 + (op.x1 === op.x0 && op.y1 === op.y0 ? 0.01 : 0), op.y1);
      ctx.stroke();
      continue;
    }
    if (op.shape === 'rect') ctx.rect(Math.min(op.x0, op.x1), Math.min(op.y0, op.y1), Math.abs(op.x1 - op.x0), Math.abs(op.y1 - op.y0));
    else ctx.ellipse((op.x0 + op.x1) / 2, (op.y0 + op.y1) / 2, Math.abs(op.x1 - op.x0) / 2, Math.abs(op.y1 - op.y0) / 2, 0, 0, Math.PI * 2);
    if (op.filled) ctx.fill();
    else ctx.stroke();
  }
  ctx.restore();
}

// ───────── fills ─────────

export interface Region {
  /** 1 where the fill goes (already grown a little under the edge of the lines) */
  mask: Uint8Array;
  /** Filling empty paper (goes behind the lines) rather than recolouring a painted area */
  empty: boolean;
  box: { x0: number; y0: number; x1: number; y1: number };
}

/** The touching area of the same colour as (bx, by), in backing pixels. Null if there's nothing to do. */
export function regionAt(d: Uint8ClampedArray, bx: number, by: number, color: string | null): Region | null {
  if (bx < 0 || by < 0 || bx >= PX || by >= PX) return null;
  const at = (x: number, y: number) => (y * PX + x) * 4;
  const s = at(bx, by);
  const empty = d[s + 3] < 128;
  const [tr, tg, tb] = [d[s], d[s + 1], d[s + 2]];
  if (color && !empty) {
    const [r, g, b] = hexRgb(color);
    if (Math.abs(tr - r) + Math.abs(tg - g) + Math.abs(tb - b) < 30) return null;
  }
  const same = (i: number) => (empty ? d[i + 3] < 128 : d[i + 3] >= 128 && Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) < 60);
  const seen = new Uint8Array(PX * PX);
  const box = { x0: bx, y0: by, x1: bx, y1: by };
  const stack = [bx, by];
  while (stack.length) {
    const y = stack.pop()!;
    let x = stack.pop()!;
    while (x > 0 && !seen[y * PX + x - 1] && same(at(x - 1, y))) x--;
    let up = false;
    let down = false;
    if (x < box.x0) box.x0 = x;
    if (y < box.y0) box.y0 = y;
    if (y > box.y1) box.y1 = y;
    for (; x < PX && !seen[y * PX + x] && same(at(x, y)); x++) {
      seen[y * PX + x] = 1;
      if (y > 0) {
        const open = !seen[(y - 1) * PX + x] && same(at(x, y - 1));
        if (open && !up) stack.push(x, y - 1);
        up = open;
      }
      if (y < PX - 1) {
        const open = !seen[(y + 1) * PX + x] && same(at(x, y + 1));
        if (open && !down) stack.push(x, y + 1);
        down = open;
      }
    }
    if (x - 1 > box.x1) box.x1 = x - 1;
  }
  return { mask: grow(seen, empty ? 2 : 1), empty, box };
}

/** Grow a mask by r pixels (square), so a fill reaches under the soft edge of a line */
function grow(m: Uint8Array, r: number): Uint8Array {
  const h = new Uint8Array(m.length);
  for (let y = 0; y < PX; y++) {
    const row = y * PX;
    let last = -1e9;
    for (let x = 0; x < PX; x++) if (m[row + x]) last = x;
    else if (x - last <= r) h[row + x] = 1;
    last = 1e9;
    for (let x = PX - 1; x >= 0; x--) {
      if (m[row + x]) {
        last = x;
        h[row + x] = 1;
      } else if (last - x <= r) h[row + x] = 1;
    }
  }
  const v = new Uint8Array(m.length);
  for (let x = 0; x < PX; x++) {
    let last = -1e9;
    for (let y = 0; y < PX; y++) if (h[y * PX + x]) last = y;
    else if (y - last <= r) v[y * PX + x] = 1;
    last = 1e9;
    for (let y = PX - 1; y >= 0; y--) {
      if (h[y * PX + x]) {
        last = y;
        v[y * PX + x] = 1;
      } else if (last - y <= r) v[y * PX + x] = 1;
    }
  }
  return v;
}

/** A canvas that is opaque exactly where the region is */
export function maskCanvas(region: Region, into: HTMLCanvasElement): HTMLCanvasElement {
  if (into.width !== PX || into.height !== PX) into.width = into.height = PX;
  const g = into.getContext('2d', { willReadFrequently: true })!;
  const img = g.createImageData(PX, PX);
  const d = img.data;
  for (let i = 0; i < region.mask.length; i++) if (region.mask[i]) d[i * 4 + 3] = 255;
  g.putImageData(img, 0, 0);
  return into;
}

/** What the bucket pours: one colour or a gradient along the drag */
export function fillStyle(ctx: CanvasRenderingContext2D, op: FillOp, box: Region['box']): string | CanvasGradient {
  if (op.mode === 'solid') return op.color;
  const x = op.x * Q;
  const y = op.y * Q;
  let x2 = op.x2 * Q;
  let y2 = op.y2 * Q;
  const short = Math.hypot(x2 - x, y2 - y) < 6 * Q;
  let g: CanvasGradient;
  if (op.mode === 'radial') {
    const r = short
      ? Math.max(...[[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]].map(([cx, cy]) => Math.hypot(cx - x, cy - y)))
      : Math.hypot(x2 - x, y2 - y);
    g = ctx.createRadialGradient(x, y, 0, x, y, Math.max(1, r));
  } else {
    // A tap without a drag: top to bottom of the area
    if (short) {
      x2 = x;
      y2 = box.y1;
      g = ctx.createLinearGradient(x, box.y0, x2, y2);
    } else g = ctx.createLinearGradient(x, y, x2, y2);
  }
  g.addColorStop(0, op.color);
  g.addColorStop(1, op.color2);
  return g;
}

/** The area a fill op would pour into, on the page as it is now */
export function fillRegion(ctx: CanvasRenderingContext2D, op: FillOp): Region | null {
  const d = ctx.getImageData(0, 0, PX, PX).data;
  return regionAt(d, Math.floor(op.x * Q), Math.floor(op.y * Q), op.mode === 'solid' ? op.color : null);
}

/** Pour a fill op onto the page. False when there was nothing to fill. */
export function applyFill(ctx: CanvasRenderingContext2D, op: FillOp, scratch: HTMLCanvasElement, maskInto: HTMLCanvasElement): boolean {
  const region = fillRegion(ctx, op);
  if (!region) return false;
  paintRegion(ctx, op, region, scratch, maskCanvas(region, maskInto));
  return true;
}

export function paintRegion(ctx: CanvasRenderingContext2D, op: FillOp, region: Region, scratch: HTMLCanvasElement, mask: HTMLCanvasElement) {
  const s = scratch.getContext('2d')!;
  s.save();
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.clearRect(0, 0, PX, PX);
  s.fillStyle = fillStyle(s, op, region.box);
  s.fillRect(0, 0, PX, PX);
  s.globalCompositeOperation = 'destination-in';
  s.drawImage(mask, 0, 0);
  s.restore();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = region.empty ? 'destination-over' : 'source-over';
  ctx.drawImage(scratch, 0, 0);
  ctx.restore();
}

// ───────── laying ops on the page ─────────

/** Draw one op onto the page (scratch is a PX×PX work canvas) */
export function applyOp(ctx: CanvasRenderingContext2D, op: Op, scratch: HTMLCanvasElement, maskInto: HTMLCanvasElement) {
  if (op.kind === 'clear') {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, PX, PX);
    ctx.restore();
    return;
  }
  if (op.kind === 'fill') {
    applyFill(ctx, op, scratch, maskInto);
    return;
  }
  const s = scratch.getContext('2d')!;
  s.setTransform(1, 0, 0, 1, 0, 0);
  s.clearRect(0, 0, PX, PX);
  if (op.kind === 'stroke') renderStroke(s, op);
  else renderShape(s, op);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = op.alpha;
  ctx.globalCompositeOperation = op.kind === 'stroke' && op.brush === 'eraser' ? 'destination-out' : op.kind === 'stroke' && op.brush === 'highlighter' ? 'multiply' : 'source-over';
  ctx.drawImage(scratch, 0, 0);
  ctx.restore();
}

// ───────── backgrounds (자유 그리기) ─────────

export type BgKind = 'solid' | 'linear' | 'radial' | 'clear';
export type BgDir = 'down' | 'right' | 'diag';
export type BgPattern = 'none' | 'grid' | 'lines' | 'dots';
export interface Bg {
  kind: BgKind;
  c1: string;
  c2: string;
  dir: BgDir;
  pattern: BgPattern;
}
export const DEFAULT_BG: Bg = { kind: 'solid', c1: '#ffffff', c2: '#bfe3ff', dir: 'down', pattern: 'none' };

export function cleanBg(v: unknown): Bg {
  const b = (v && typeof v === 'object' ? v : {}) as Partial<Bg>;
  return {
    kind: (['solid', 'linear', 'radial', 'clear'] as BgKind[]).includes(b.kind as BgKind) ? (b.kind as BgKind) : DEFAULT_BG.kind,
    c1: typeof b.c1 === 'string' && isHex(b.c1) ? b.c1 : DEFAULT_BG.c1,
    c2: typeof b.c2 === 'string' && isHex(b.c2) ? b.c2 : DEFAULT_BG.c2,
    dir: (['down', 'right', 'diag'] as BgDir[]).includes(b.dir as BgDir) ? (b.dir as BgDir) : DEFAULT_BG.dir,
    pattern: (['none', 'grid', 'lines', 'dots'] as BgPattern[]).includes(b.pattern as BgPattern) ? (b.pattern as BgPattern) : DEFAULT_BG.pattern,
  };
}

export function renderBg(ctx: CanvasRenderingContext2D, bg: Bg) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, PX, PX);
  if (bg.kind === 'solid') {
    ctx.fillStyle = bg.c1;
    ctx.fillRect(0, 0, PX, PX);
  } else if (bg.kind === 'linear' || bg.kind === 'radial') {
    const g =
      bg.kind === 'radial'
        ? ctx.createRadialGradient(PX / 2, PX / 2, 0, PX / 2, PX / 2, PX * 0.71)
        : bg.dir === 'right'
          ? ctx.createLinearGradient(0, 0, PX, 0)
          : bg.dir === 'diag'
            ? ctx.createLinearGradient(0, 0, PX, PX)
            : ctx.createLinearGradient(0, 0, 0, PX);
    g.addColorStop(0, bg.c1);
    g.addColorStop(1, bg.c2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, PX, PX);
  }
  if (bg.pattern !== 'none') {
    const base = bg.kind === 'clear' ? '#ffffff' : bg.kind === 'solid' ? bg.c1 : mix(bg.c1, bg.c2, 0.5);
    const ink = lightness(base) > 0.55 ? 'rgba(40, 50, 80, 0.16)' : 'rgba(255, 255, 255, 0.2)';
    ctx.fillStyle = ink;
    const step = (bg.pattern === 'lines' ? 30 : 24) * Q;
    if (bg.pattern === 'dots') {
      for (let y = step / 2; y < PX; y += step) for (let x = step / 2; x < PX; x += step) ctx.fillRect(x - Q, y - Q, Q * 2, Q * 2);
    } else {
      for (let y = step; y < PX; y += step) ctx.fillRect(0, y, PX, Q);
      if (bg.pattern === 'grid') for (let x = step; x < PX; x += step) ctx.fillRect(x, 0, Q, PX);
    }
  }
  ctx.restore();
}

// ───────── palette ─────────

const HUES: [string, string][] = [
  ['#e63946', '빨강'],
  ['#ff8c1a', '주황'],
  ['#ffd23f', '노랑'],
  ['#8ac926', '연두'],
  ['#2a9d4b', '초록'],
  ['#1b9e8f', '청록'],
  ['#4cc9f0', '하늘'],
  ['#3a86ff', '파랑'],
  ['#3046a8', '남색'],
  ['#8e44ad', '보라'],
  ['#ff8fab', '분홍'],
  ['#8d5a3b', '갈색'],
];
const GRAYS: [string, string][] = [
  ['#ffffff', '하양'],
  ['#f2ede4', '미색'],
  ['#d9d9d9', '밝은 회색'],
  ['#b3b3b3', '연한 회색'],
  ['#8c8c8c', '회색'],
  ['#666666', '짙은 회색'],
  ['#404040', '먹색'],
  ['#3a2c22', '고동'],
  ['#ffcf9e', '살구'],
  ['#c9a27a', '모래'],
  ['#808a2e', '올리브'],
  ['#000000', '검정'],
];

/** 48 colours: each hue light, plain and dark, then neutrals */
export const PALETTE: [string, string][] = [
  ...HUES.map(([c, n]) => [mix(c, '#ffffff', 0.55), `연한 ${n}`] as [string, string]),
  ...HUES,
  ...HUES.map(([c, n]) => [mix(c, '#000000', 0.38), `진한 ${n}`] as [string, string]),
  ...GRAYS,
];

export const DEFAULT_RECENT = ['#e63946', '#ff8c1a', '#ffd23f', '#2a9d4b', '#3a86ff', '#8d5a3b', '#3a2c22'];

/** Background swatches for 자유 그리기 */
export const BG_SWATCHES: [string, string][] = [
  ['#ffffff', '하양'],
  ['#fff6e0', '크림'],
  ['#f2e3c9', '크라프트'],
  ['#ffe3ea', '연분홍'],
  ['#e1f5e4', '민트'],
  ['#dcefff', '하늘'],
  ['#ece4ff', '라일락'],
  ['#fff3a8', '레몬'],
  ['#2b2b2b', '먹색'],
  ['#1d2a4d', '밤하늘'],
  ['#1f4d3a', '칠판'],
  ['#000000', '검정'],
];
