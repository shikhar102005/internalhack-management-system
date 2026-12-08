import { useEffect, useRef } from 'react';

export function PixelShape({ kind }: { kind: 'brand' | 'status' }) {
  const skin = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = skin.current;
    if (!el || !window.matchMedia) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let timer: number;
    function rest() {
      el!.classList.remove('shifted');
      if (!motion.matches) timer = window.setTimeout(shift, 3400 + Math.random() * 4800);
    }
    function shift() {
      const horizontal = Math.random() < 0.5;
      const position = 3 + Math.random() * 92;
      const end = position + 1 + Math.random() * 1.5;
      const direction = Math.random() < 0.5 ? -1 : 1;
      const style = el!.style;
      style.setProperty('--axis', horizontal ? 'to bottom' : 'to right');
      style.setProperty('--start', position + '%');
      style.setProperty('--end', end + '%');
      style.setProperty('--dx', horizontal ? direction * 0.85 + '%' : '0%');
      style.setProperty('--dy', horizontal ? '0%' : direction + '%');
      el!.classList.add('shifted');
      timer = window.setTimeout(rest, 320 + Math.random() * 280);
    }
    function reset() { clearTimeout(timer); rest(); }
    rest();
    motion.addEventListener('change', reset);
    return () => { clearTimeout(timer); motion.removeEventListener('change', reset); };
  }, [kind]);
  return <div ref={skin} className={'pixel-shape ' + kind + '-shape'} aria-hidden="true" />;
}
