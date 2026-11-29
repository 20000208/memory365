import React, { useEffect, useRef, useState } from 'react';
import { hexToHsv, hsvToHex, isHex, lightness } from './paint';

/** Saturation/brightness square, hue bar and a hex box */
export const HsvPicker: React.FC<{ value: string; onChange: (hex: string) => void; onDone?: () => void }> = ({ value, onChange, onDone }) => {
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(value));
  const [text, setText] = useState(value);
  const mine = useRef(value);

  // Follow a colour chosen elsewhere (keeping the hue when it's a grey)
  useEffect(() => {
    if (value.toLowerCase() === mine.current.toLowerCase()) return;
    mine.current = value;
    const n = hexToHsv(value);
    setHsv(([h]) => [n[1] === 0 || n[2] === 0 ? h : n[0], n[1], n[2]]);
    setText(value);
  }, [value]);

  const set = (h: number, s: number, v: number) => {
    setHsv([h, s, v]);
    const hex = hsvToHex(h, s, v);
    mine.current = hex;
    setText(hex);
    onChange(hex);
  };

  const track = (e: React.PointerEvent<HTMLDivElement>, fn: (fx: number, fy: number) => void) => {
    const r = e.currentTarget.getBoundingClientRect();
    fn(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)));
  };
  const drag = (fn: (fx: number, fy: number) => void) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      track(e, fn);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.buttons) track(e, fn);
    },
    onPointerUp: () => onDone?.(),
  });

  const [h, s, v] = hsv;
  return (
    <div className="space-y-2.5">
      <div
        className="relative h-32 w-full touch-none rounded-lg border border-line"
        style={{ background: `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, ${hsvToHex(h, 1, 1)})` }}
        role="slider"
        aria-label="채도와 밝기"
        aria-valuetext={text}
        {...drag((fx, fy) => set(h, fx, 1 - fy))}
      >
        <span
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow"
          style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%`, background: hsvToHex(h, s, v), borderColor: lightness(hsvToHex(h, s, v)) > 0.6 ? '#333' : '#fff' }}
        />
      </div>
      <div
        className="relative h-5 w-full touch-none rounded-md border border-line"
        style={{ background: 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)' }}
        role="slider"
        aria-label="색상"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(h)}
        {...drag((fx) => set(Math.min(359.9, fx * 360), s || 0.8, v || 0.9))}
      >
        <span className="pointer-events-none absolute inset-y-[-3px] w-2 -translate-x-1/2 rounded-sm border-2 border-white shadow" style={{ left: `${(h / 360) * 100}%`, background: hsvToHex(h, 1, 1) }} />
      </div>
      <label className="flex items-center gap-2 text-xs font-bold text-ink-2">
        <span className="h-8 w-8 shrink-0 rounded-md border border-line" style={{ background: hsvToHex(h, s, v) }} aria-hidden="true" />
        색 코드
        <input
          value={text}
          maxLength={7}
          spellCheck={false}
          onChange={(e) => {
            const t = e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`;
            setText(t);
            if (isHex(t)) {
              const n = hexToHsv(t);
              setHsv(([oh]) => [n[1] === 0 ? oh : n[0], n[1], n[2]]);
              mine.current = t.toLowerCase();
              onChange(t.toLowerCase());
            }
          }}
          onBlur={() => onDone?.()}
          className="h-8 min-w-0 flex-1 rounded-md border border-line bg-surface-2 px-2 font-mono text-sm uppercase text-ink"
        />
      </label>
    </div>
  );
};

/** A grid of colour squares */
export const SwatchGrid: React.FC<{ colors: [string, string][]; value: string; columns: number; onPick: (hex: string) => void }> = ({ colors, value, columns, onPick }) => (
  <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
    {colors.map(([c, name]) => {
      const on = c.toLowerCase() === value.toLowerCase();
      return (
        <button
          key={c + name}
          type="button"
          aria-label={name}
          aria-pressed={on}
          title={name}
          onClick={() => onPick(c)}
          className={`aspect-square w-full rounded-[4px] border ${on ? 'border-ink ring-2 ring-ink ring-offset-1 ring-offset-surface' : 'border-line'}`}
          style={{ background: c }}
        />
      );
    })}
  </div>
);
