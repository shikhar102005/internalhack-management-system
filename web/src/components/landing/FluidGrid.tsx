import { useEffect, useRef } from 'react';
import mesh from './grid-points.json';

const RADIUS = 320;
// Intersections follow the Figma grid. Both families of curves share the same points.
const rowsAndColumns = [...mesh, ...mesh[0].map((_, column) => mesh.map(row => row[column]))];
type Point = readonly number[];

function curve(points: Point[]) {
  const [first, ...rest] = points;
  let d = `M${first[0]} ${first[1]}`;
  for (let i = 0; i < rest.length - 1; i++) {
    const [x, y] = rest[i];
    const next = rest[i + 1];
    d += `Q${x} ${y} ${((x + next[0]) / 2).toFixed(2)} ${((y + next[1]) / 2).toFixed(2)}`;
  }
  return d + 'L' + rest[rest.length - 1].join(' ');
}

const resting = rowsAndColumns.map(curve);

export function FluidGrid() {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el || !window.matchMedia) return;
    const paths = Array.from(el.querySelectorAll('path'));
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let bounds = el.getBoundingClientRect();
    let frame = 0, last = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0;
    let strength = 0, targetStrength = 0;
    const dirty = new Set<number>();

    function draw(time: number) {
      const dt = Math.min(64, time - last);
      last = time;
      const follow = 1 - Math.exp(-dt / 48);
      x += (targetX - x) * follow;
      y += (targetY - y) * follow;
      strength += (targetStrength - strength) * (1 - Math.exp(-dt / 125));
      const sx = bounds.width / 1440, sy = bounds.height / 900;
      rowsAndColumns.forEach((line, index) => {
        let moved = false;
        const points = line.map(point => {
          const dx = point[0] * sx - x, dy = point[1] * sy - y;
          const falloff = 1 - (dx * dx + dy * dy) / (RADIUS * RADIUS);
          if (falloff <= 0 || strength < .002) return point;
          moved = true;
          const shift = .65 * strength * falloff ** 3;
          return [+(point[0] + dx * shift / sx).toFixed(2), +(point[1] + dy * shift / sy).toFixed(2)];
        });
        if (moved) {
          paths[index].setAttribute('d', curve(points));
          dirty.add(index);
        } else if (dirty.delete(index)) paths[index].setAttribute('d', resting[index]);
      });
      const moving = Math.abs(x - targetX) + Math.abs(y - targetY) > .15 ||
        Math.abs(strength - targetStrength) > .001;
      frame = moving ? requestAnimationFrame(draw) : 0;
    }
    function animate() {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }
    function move(event: PointerEvent) {
      if (motion.matches || event.pointerType === 'touch') return;
      targetX = event.clientX - bounds.left;
      targetY = event.clientY - bounds.top;
      if (strength < .003) { x = targetX; y = targetY; }
      targetStrength = 1;
      animate();
    }
    function relax() { targetStrength = 0; animate(); }
    function leave(event: PointerEvent) { if (!event.relatedTarget) relax(); }
    const resize = () => { bounds = el.getBoundingClientRect(); if (strength) animate(); };
    function stop() {
      cancelAnimationFrame(frame);
      for (const i of dirty) paths[i].setAttribute('d', resting[i]);
      dirty.clear();
      frame = strength = targetStrength = 0;
    }
    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerout', leave);
    window.addEventListener('blur', relax);
    motion.addEventListener('change', stop);
    return () => {
      stop();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerout', leave);
      window.removeEventListener('blur', relax);
      motion.removeEventListener('change', stop);
    };
  }, []);

  return <svg ref={svg} className="landing-grid" viewBox="0 0 1440 900" preserveAspectRatio="none"
    fill="none" stroke="#404040" strokeWidth="5" aria-hidden="true">
    {resting.map((d, i) => <path key={i} d={d} />)}
  </svg>;
}
