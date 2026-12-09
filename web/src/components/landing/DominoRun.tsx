import { useEffect, useRef, useState, type CSSProperties } from 'react';

type Pattern =
  | { color: 'green' | 'yellow' | 'orange'; layout?: 'line' }
  | { color: 'pink' | 'green'; layout: 'ring' }
  | { color: 'orange'; layout: 'vertical' };

export function DominoRun({ color, layout = 'line' }: Pattern) {
  const ring = layout === 'ring';
  const green = color === 'green';
  const count = ring ? 12 : green ? 10 : 5;
  const [fallen, setFallen] = useState<ReadonlySet<number>>(new Set());
  const pending = useRef(new Map<number, number>());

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
        setFallen(previous => new Set(previous).add(i));
      }, delay);
      pending.current.set(i, timer);
    }
  }

  return <div className={`domino-run ${ring ? 'ring ring-' + color : color} ${layout === 'vertical' ? 'vertical-run' : ''}`} role="group" aria-label={color + (ring ? ' domino ring' : ' dominoes')}>
    {Array.from({ length: count }, (_, index) => (
      <button type="button" key={index} className="domino" data-fallen={fallen.has(index)}
        style={{ '--i': index } as CSSProperties}
        aria-label={`Topple ${color} domino ${index + 1} and the following pieces`}
        onPointerEnter={event => { if (color !== 'orange' && event.pointerType !== 'touch') topple(index); }}
        onPointerMove={color === 'orange' ? event => { if (event.pointerType !== 'touch') topple(index); } : undefined}
        onClick={() => topple(index)}>
        {ring ? <span className="ring-tile" aria-hidden="true" /> : green ? <>
          <span className="domino-upright" />
          <span className="domino-fallen">
            <img src="/landing/domino-face.svg" alt="" />
            <img src="/landing/domino-edge.svg" alt="" />
          </span>
        </> : <span className={layout === 'vertical' ? 'yellow-tile' : color + '-tile'} aria-hidden="true" />}
      </button>
    ))}
  </div>;
}
