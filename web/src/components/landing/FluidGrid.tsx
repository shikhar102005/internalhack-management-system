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

interface FluidGridProps {
  variant?: 'landing' | 'dashboard';
}

export function FluidGrid({ variant = 'landing' }: FluidGridProps) {
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = svg.current;
    if (!el || !window.matchMedia) return;
    const svgEl = el;
    const paths = Array.from(svgEl.querySelectorAll('path'));
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const coarse = window.matchMedia('(hover: none), (pointer: coarse)');
    let bounds = svgEl.getBoundingClientRect();
    let frame = 0, last = 0;
    let x = 0, y = 0, targetX = 0, targetY = 0;
    let strength = 0, targetStrength = 0;
    let touchPointerId: number | null = null;
    let touchIdentifier: number | null = null;
    let touchStarted = 0, touchRelease = 0;
    let disposed = false;

    function refreshBounds() {
      bounds = svgEl.getBoundingClientRect();
    }

    function draw(time: number) {
      if (disposed || motion.matches || document.hidden) {
        frame = 0;
        return;
      }
      if (coarse.matches && targetStrength === 0 && strength < 0.002 && time - last < 40) {
        frame = requestAnimationFrame(draw);
        return;
      }
      const dt = Math.min(64, Math.max(1, time - last));
      last = time;
      const follow = 1 - Math.exp(-dt / 48);
      x += (targetX - x) * follow;
      y += (targetY - y) * follow;
      strength += (targetStrength - strength) * (1 - Math.exp(-dt / 125));
      const sx = Math.max(0.01, bounds.width / 1440);
      const sy = Math.max(0.01, bounds.height / 900);
      const t = time * 0.0014;
      const radius = coarse.matches ? Math.min(160, bounds.width * 0.35) : RADIUS;

      rowsAndColumns.forEach((line, index) => {
        const points = line.map(point => {
          const waveX = Math.sin(t + point[0] * 0.0045 + point[1] * 0.003) * 14;
          const waveY = Math.cos(t * 0.85 + point[1] * 0.005 - point[0] * 0.0025) * 12;
          const wx = point[0] + waveX;
          const wy = point[1] + waveY;

          if (strength >= 0.002) {
            const dx = wx * sx - x;
            const dy = wy * sy - y;
            const falloff = 1 - (dx * dx + dy * dy) / (radius * radius);
            if (falloff > 0) {
              const shift = 0.65 * strength * falloff ** 3;
              return [
                +(wx + (dx * shift) / sx).toFixed(2),
                +(wy + (dy * shift) / sy).toFixed(2),
              ];
            }
          }
          return [+wx.toFixed(2), +wy.toFixed(2)];
        });
        paths[index]?.setAttribute('d', curve(points));
      });

      frame = requestAnimationFrame(draw);
    }

    function animate() {
      if (frame || motion.matches || document.hidden || disposed) return;
      last = performance.now();
      frame = requestAnimationFrame(draw);
    }

    function applyPoint(clientX: number, clientY: number) {
      targetX = clientX - bounds.left;
      targetY = clientY - bounds.top;
      if (strength < 0.003) {
        x = targetX;
        y = targetY;
      }
      targetStrength = 1;
      animate();
    }

    function move(event: PointerEvent) {
      if (motion.matches) return;
      if (event.pointerType === 'touch') {
        if (event.pointerId !== touchPointerId) return;
        refreshBounds();
        applyPoint(event.clientX, event.clientY);
        return;
      }
      applyPoint(event.clientX, event.clientY);
    }

    function relax() {
      window.clearTimeout(touchRelease);
      touchPointerId = null;
      touchIdentifier = null;
      targetStrength = 0;
    }

    function scheduleTouchRelax() {
      window.clearTimeout(touchRelease);
      const remaining = Math.max(0, 120 - (performance.now() - touchStarted));
      if (remaining === 0) relax();
      else touchRelease = window.setTimeout(relax, remaining);
    }

    function isJigsawTarget(target: EventTarget | null) {
      return target instanceof Element && target.closest('.vit-jigsaw-hit') !== null;
    }

    function startTouch(event: PointerEvent) {
      if (event.pointerType !== 'touch' || !event.isPrimary || motion.matches) return;
      if (isJigsawTarget(event.target)) return;
      window.clearTimeout(touchRelease);
      touchPointerId = event.pointerId;
      touchStarted = performance.now();
      refreshBounds();
      applyPoint(event.clientX, event.clientY);
    }

    function endTouch(event: PointerEvent) {
      if (event.pointerType !== 'touch' || event.pointerId !== touchPointerId) return;
      touchPointerId = null;
      if (event.type === 'pointercancel') {
        // Mobile browsers fire pointercancel when native scrolling starts even while passive
        // TouchEvents keep streaming; wait for touchend/touchcancel if a touch is still active.
        if (touchIdentifier === null) relax();
        return;
      }
      if (touchIdentifier === null) scheduleTouchRelax();
    }

    function findTouch(list: TouchList, id: number): Touch | null {
      for (let i = 0; i < list.length; i++) {
        const item = list.item(i);
        if (item && item.identifier === id) return item;
      }
      return null;
    }

    function onTouchStart(event: TouchEvent) {
      if (motion.matches || touchIdentifier !== null || isJigsawTarget(event.target)) return;
      const touch = event.changedTouches.item(0);
      if (!touch) return;
      window.clearTimeout(touchRelease);
      touchIdentifier = touch.identifier;
      touchStarted = performance.now();
      refreshBounds();
      applyPoint(touch.clientX, touch.clientY);
    }

    function onTouchMove(event: TouchEvent) {
      if (motion.matches || touchIdentifier === null) return;
      const touch = findTouch(event.touches, touchIdentifier) ?? findTouch(event.changedTouches, touchIdentifier);
      if (!touch) return;
      refreshBounds();
      applyPoint(touch.clientX, touch.clientY);
    }

    function onTouchEnd(event: TouchEvent) {
      if (touchIdentifier === null || !findTouch(event.changedTouches, touchIdentifier)) return;
      touchIdentifier = null;
      if (touchPointerId !== null) return;
      if (event.type === 'touchcancel') relax();
      else scheduleTouchRelax();
    }

    function leave(event: PointerEvent) {
      if (event.pointerType !== 'touch' && !event.relatedTarget) relax();
    }

    const resize = () => {
      refreshBounds();
      animate();
    };

    function syncMotion() {
      if (motion.matches || document.hidden) {
        cancelAnimationFrame(frame);
        relax();
        frame = strength = 0;
        resting.forEach((d, i) => paths[i]?.setAttribute('d', d));
      } else {
        refreshBounds();
        animate();
      }
    }

    window.addEventListener('resize', resize);
    window.addEventListener('scroll', refreshBounds, { passive: true, capture: true });
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerdown', startTouch, { passive: true });
    window.addEventListener('pointerup', endTouch);
    window.addEventListener('pointercancel', endTouch);
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', onTouchEnd, { passive: true });
    window.addEventListener('pointerout', leave);
    window.addEventListener('blur', relax);
    document.addEventListener('visibilitychange', syncMotion);
    motion.addEventListener('change', syncMotion);
    coarse.addEventListener('change', syncMotion);

    animate();

    return () => {
      disposed = true;
      window.clearTimeout(touchRelease);
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', refreshBounds, true);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerdown', startTouch);
      window.removeEventListener('pointerup', endTouch);
      window.removeEventListener('pointercancel', endTouch);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('pointerout', leave);
      window.removeEventListener('blur', relax);
      document.removeEventListener('visibilitychange', syncMotion);
      motion.removeEventListener('change', syncMotion);
      coarse.removeEventListener('change', syncMotion);
    };
  }, []);

  return (
    <svg
      ref={svg}
      className={
        variant === 'dashboard'
          ? 'pointer-events-none fixed inset-0 z-0 h-full w-full opacity-45'
          : 'landing-grid'
      }
      viewBox="0 0 1440 900"
      preserveAspectRatio="none"
      fill="none"
      stroke={variant === 'dashboard' ? '#353542' : '#404040'}
      strokeWidth={variant === 'dashboard' ? 4 : 5}
      aria-hidden="true"
    >
      {resting.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
