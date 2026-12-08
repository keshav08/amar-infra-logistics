'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';

const MIN_SCALE = 1;
const MAX_SCALE = 5;
const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

type View = { scale: number; x: number; y: number };
const FIT: View = { scale: 1, x: 0, y: 0 };

/**
 * A photo that can be zoomed and moved in place, beside other work: pinch or the + and − buttons to zoom, drag to
 * move once zoomed, double-tap to zoom in or back out. A trackpad pinch (or Ctrl and the mouse wheel) zooms too; the
 * wheel alone still scrolls the page. Give it a `key` of the photo, so a new photo opens fitted.
 */
export function ZoomPanImage({ src, alt, className = '' }: { src: string; alt: string; className?: string }) {
  const [view, setView] = useState<View>(FIT);
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; scale: number } | null>(null);

  const zoomTo = (scale: number) => setView((v) => (clampScale(scale) === 1 ? FIT : { ...v, scale: clampScale(scale) }));

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      setView((v) => {
        const scale = clampScale(v.scale * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
        return scale === 1 ? FIT : { ...v, scale };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const distance = () => {
    const [a, b] = [...pointers.current.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) pinch.current = { distance: distance(), scale: view.scale };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const before = pointers.current.get(e.pointerId);
    if (!before) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2 && pinch.current) {
      zoomTo((pinch.current.scale * distance()) / pinch.current.distance);
      return;
    }
    const dx = e.clientX - before.x;
    const dy = e.clientY - before.y;
    setView((v) => (v.scale > 1 ? { ...v, x: v.x + dx, y: v.y + dy } : v));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
  };

  const button =
    'w-9 h-9 rounded-lg bg-black/70 text-white flex items-center justify-center hover:bg-black/85 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400';

  return (
    <div className={`relative overflow-hidden bg-black ${className}`}>
      <div
        ref={frame}
        data-testid="zoom-pan-frame"
        data-scale={view.scale}
        className={`w-full h-full touch-none select-none ${view.scale > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => zoomTo(view.scale > 1 ? 1 : 2.5)}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="w-full h-full object-contain pointer-events-none"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`, transformOrigin: 'center center' }}
        />
      </div>
      <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
        <button type="button" className={button} onClick={() => zoomTo(view.scale / 1.5)} disabled={view.scale <= MIN_SCALE} aria-label="Zoom out">
          <Minus className="w-4 h-4" aria-hidden="true" />
        </button>
        <button type="button" className={button} onClick={() => setView(FIT)} disabled={view.scale === 1} aria-label="Fit the photo">
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
        </button>
        <button type="button" className={button} onClick={() => zoomTo(view.scale * 1.5)} disabled={view.scale >= MAX_SCALE} aria-label="Zoom in">
          <Plus className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
