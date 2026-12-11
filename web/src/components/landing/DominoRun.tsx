import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';

/**
 * Shared touch/mouse interaction hook for domino chains. Triggers on touch tap
 * without interfering with scrolling or double-firing via synthetic mouse/click events,
 * while preserving desktop mouse hover behavior.
 */
export function useDominoTouchHandlers(
  onTopple: (index: number) => void,
  hoverOnMove = false,
) {
  const touchStartRef = useRef<{ index: number; pointerId: number; x: number; y: number } | null>(null);
  const lastTouchEventRef = useRef<number | null>(null);

  const isRecentTouch = () =>
    lastTouchEventRef.current !== null && performance.now() - lastTouchEventRef.current < 600;

  return function getDominoProps(index: number) {
    return {
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType === 'touch') {
          touchStartRef.current = {
            index,
            pointerId: event.pointerId,
            x: event.clientX,
            y: event.clientY,
          };
        }
      },
      onPointerCancel: (event: PointerEvent<HTMLButtonElement>) => {
        if (touchStartRef.current?.pointerId === event.pointerId) {
          touchStartRef.current = null;
        }
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        if (event.pointerType !== 'touch') return;
        const start = touchStartRef.current;
        touchStartRef.current = null;
        lastTouchEventRef.current = performance.now();
        if (!start || start.index !== index || start.pointerId !== event.pointerId) return;
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
        onTopple(index);
      },
      onPointerEnter: hoverOnMove
        ? undefined
        : (event: PointerEvent<HTMLButtonElement>) => {
            if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
            if (isRecentTouch()) return;
            onTopple(index);
          },
      onPointerMove: hoverOnMove
        ? (event: PointerEvent<HTMLButtonElement>) => {
            if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return;
            if (isRecentTouch()) return;
            onTopple(index);
          }
        : undefined,
      onClick: () => {
        if (isRecentTouch()) return;
        onTopple(index);
      },
    };
  };
}

type Pattern = (
  | { color: 'green' | 'yellow' | 'orange'; layout?: 'line' }
  | { color: 'pink' | 'green'; layout: 'ring' }
  | { color: 'orange'; layout: 'vertical' }
) & {
  externalTrigger?: boolean;
  onComplete?: () => void;
  direction?: 'ltr' | 'rtl';
};

function lerpHex(a: string, b: string, t: number): string {
  const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  const rgb = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function getTileColors(color: string, index: number, count: number): { edge: string; face: string } {
  const t = count > 1 ? index / (count - 1) : 0;
  if (color === 'green') {
    const edge = t < 0.5 ? lerpHex('#55d89a', '#a8b7e8', t * 2) : lerpHex('#a8b7e8', '#fd8df1', (t - 0.5) * 2);
    const face = lerpHex(edge, '#ffffff', 0.36);
    return { edge, face };
  }
  if (color === 'orange') {
    const edge = lerpHex('#fb6600', '#fdb933', t);
    const face = lerpHex(edge, '#ffffff', 0.4);
    return { edge, face };
  }
  if (color === 'yellow') {
    const edge = lerpHex('#fdd633', '#fca632', t);
    const face = lerpHex(edge, '#ffffff', 0.42);
    return { edge, face };
  }
  return { edge: '#fd8df1', face: '#ffc0f8' };
}

export function DominoRun({
  color,
  layout = 'line',
  externalTrigger = false,
  onComplete,
  direction,
}: Pattern) {
  const ring = layout === 'ring';
  const green = color === 'green';
  const isLtrOrange = color === 'orange' && direction === 'ltr';
  const count = ring ? 12 : green ? 10 : isLtrOrange ? 8 : 5;
  const [fallen, setFallen] = useState<ReadonlySet<number>>(new Set());
  const pending = useRef(new Map<number, number>());
  const completedRef = useRef(false);
  const getDominoProps = useDominoTouchHandlers(topple, color === 'orange');

  useEffect(() => {
    const timers = pending.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  function topple(start: number) {
    if (fallen.has(start) || pending.current.has(start)) return;
    const immediate = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (let step = 0; step < (ring ? count : count - start); step++) {
      const i = (start + step) % count;
      if (fallen.has(i) || pending.current.has(i)) continue;
      const delay = immediate ? 0 : step * 86;
      const timer = window.setTimeout(() => {
        pending.current.delete(i);
        setFallen((previous) => {
          const next = new Set(previous).add(i);
          if (i === count - 1 && !completedRef.current) {
            completedRef.current = true;
            onComplete?.();
          }
          return next;
        });
      }, delay);
      pending.current.set(i, timer);
    }
  }

  useEffect(() => {
    if (externalTrigger) {
      topple(0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalTrigger]);

  return (
    <div
      className={`domino-run ${ring ? 'ring ring-' + color : color} ${
        layout === 'vertical' ? 'vertical-run' : ''
      } ${isLtrOrange ? 'orange-ltr' : ''}`}
      role="group"
      aria-label={color + (ring ? ' domino ring' : ' dominoes')}
    >
      {Array.from({ length: count }, (_, index) => {
        const { edge, face } = getTileColors(color, index, count);
        return (
          <button
            type="button"
            key={index}
            className="domino"
            data-fallen={fallen.has(index)}
            style={
              {
                '--i': index,
                '--tile-edge': edge,
                '--tile-face': face,
              } as CSSProperties
            }
            aria-label={`Topple ${color} domino ${index + 1} and the following pieces`}
            {...getDominoProps(index)}
          >
            {ring ? (
              <span className="ring-tile" aria-hidden="true" />
            ) : green ? (
              <>
                <span className="domino-upright" aria-hidden="true" />
                <span className="domino-fallen" aria-hidden="true">
                  <span className="domino-fallen-face" />
                  <span className="domino-fallen-edge" />
                </span>
              </>
            ) : (
              <span
                className={layout === 'vertical' ? 'yellow-tile' : color + '-tile'}
                aria-hidden="true"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}
