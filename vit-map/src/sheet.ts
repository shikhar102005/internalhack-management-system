const SHEET_MQ = "(max-width: 760px), (pointer: coarse) and (max-width: 900px)";
const LANDSCAPE_MQ = "(max-height: 500px) and (orientation: landscape) and (pointer: coarse)";

const canSheetDrag = () =>
  window.matchMedia(SHEET_MQ).matches && !window.matchMedia(LANDSCAPE_MQ).matches;

export function attachSheetDrag(
  el: HTMLElement,
  opts: { handle: string; expandable?: boolean; dismiss: () => void },
): void {
  let startY = 0;
  let curY = 0;
  let lastT = 0;
  let vel = 0;
  let active = false;

  const resetStyle = () => {
    el.style.transform = "";
    el.style.transition = "";
    el.classList.remove("dragging");
  };

  el.addEventListener(
    "touchstart",
    (e) => {
      if (!canSheetDrag() || e.touches.length !== 1) return;
      const target = e.target as HTMLElement;
      if (!target.closest(opts.handle) || target.closest("button, a")) return;
      active = true;
      startY = curY = e.touches[0].clientY;
      lastT = e.timeStamp;
      vel = 0;
      el.classList.add("dragging");
    },
    { passive: true },
  );

  el.addEventListener(
    "touchmove",
    (e) => {
      if (!active) return;
      const y = e.touches[0].clientY;
      const dt = Math.max(1, e.timeStamp - lastT);
      vel = (y - curY) / dt;
      curY = y;
      lastT = e.timeStamp;
      const dy = y - startY;
      const clamped = dy > 0 ? dy : dy * (opts.expandable ? 0.35 : 0.15);
      el.style.transition = "none";
      el.style.transform = `translateY(${clamped}px)`;
      if (e.cancelable) e.preventDefault();
    },
    { passive: false },
  );

  const dismissAnim = () => {
    el.style.transition = "transform 200ms ease-in";
    el.style.transform = `translateY(${curY - startY}px)`;
    requestAnimationFrame(() => {
      el.style.transform = "translateY(100%)";
    });
    setTimeout(() => {
      opts.dismiss();
      resetStyle();
    }, 200);
  };

  const end = () => {
    if (!active) return;
    active = false;
    const dy = curY - startY;
    resetStyle();
    if (Math.abs(dy) < 6) {
      if (opts.expandable) el.classList.toggle("expanded");
      return;
    }
    const downFast = dy > 90 || vel > 0.55;
    const upFast = dy < -45 || vel < -0.55;
    if (downFast) {
      if (el.classList.contains("expanded") && dy < window.innerHeight * 0.45) {
        el.classList.remove("expanded");
        return;
      }
      dismissAnim();
    } else if (upFast && opts.expandable) {
      el.classList.add("expanded");
    }
  };

  el.addEventListener("touchend", end);
  el.addEventListener("touchcancel", end);
}

export function haptic(ms = 8): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // Haptic feedback is optional.
  }
}
