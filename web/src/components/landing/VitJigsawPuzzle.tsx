import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import './vit-jigsaw.css';

const STAGE_W = 1360;
const STAGE_H = 1260;
const BOARD_X = 180;
const BOARD_Y = 110;
const BOARD_SIZE = 1000;
const QUAD = 500;
const PAD = 110;
const BOX_SIZE = QUAD + PAD * 2; // 720
const SNAP_DISTANCE = 95;
const EDGE_MARGIN = 12;

export type PieceId = 'tl' | 'tr' | 'bl' | 'br';

interface PieceSpec {
  id: PieceId;
  label: string;
  qx: number;
  qy: number;
  /** Edges in clockwise order: top, right, bottom, left (+1 = tab out, -1 = socket in, 0 = flat) */
  edges: readonly [0 | 1 | -1, 0 | 1 | -1, 0 | 1 | -1, 0 | 1 | -1];
  /** Visible shape bounds relative to the 720x720 SVG viewBox origin */
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  scatterOffset: { dx: number; dy: number; tilt: number };
  floatDelay: string;
  floatDuration: string;
}

const PIECE_SPECS: readonly PieceSpec[] = [
  {
    id: 'tl',
    label: 'Top-left',
    qx: 0,
    qy: 0,
    edges: [0, 1, -1, 0],
    bounds: { minX: PAD, maxX: PAD + QUAD + 98, minY: PAD, maxY: PAD + QUAD },
    scatterOffset: { dx: -145, dy: -75, tilt: -4 },
    floatDelay: '0s',
    floatDuration: '4.4s',
  },
  {
    id: 'tr',
    label: 'Top-right',
    qx: QUAD,
    qy: 0,
    edges: [0, 0, 1, -1],
    bounds: { minX: PAD, maxX: PAD + QUAD, minY: PAD, maxY: PAD + QUAD + 98 },
    scatterOffset: { dx: 130, dy: -55, tilt: 3.5 },
    floatDelay: '-1.3s',
    floatDuration: '4.9s',
  },
  {
    id: 'bl',
    label: 'Bottom-left',
    qx: 0,
    qy: QUAD,
    edges: [1, -1, 0, 0],
    bounds: { minX: PAD, maxX: PAD + QUAD, minY: PAD - 98, maxY: PAD + QUAD },
    scatterOffset: { dx: -130, dy: 90, tilt: 3 },
    floatDelay: '-2.1s',
    floatDuration: '4.7s',
  },
  {
    id: 'br',
    label: 'Bottom-right',
    qx: QUAD,
    qy: QUAD,
    edges: [-1, 0, 0, 1],
    bounds: { minX: PAD - 98, maxX: PAD + QUAD, minY: PAD, maxY: PAD + QUAD },
    scatterOffset: { dx: 125, dy: 105, tilt: -3.5 },
    floatDelay: '-0.7s',
    floatDuration: '5.1s',
  },
];

function edgePath(x1: number, y1: number, x2: number, y2: number, dir: -1 | 0 | 1): string {
  if (dir === 0) return `L ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  const tx = dx / len;
  const ty = dy / len;
  // Outward normal for clockwise SVG polygon
  const nx = ty * dir;
  const ny = -tx * dir;
  const pt = (u: number, v: number) => {
    const px = x1 + u * dx + v * len * nx;
    const py = y1 + u * dy + v * len * ny;
    return `${px.toFixed(2)} ${py.toFixed(2)}`;
  };
  return [
    `L ${pt(0.37, 0)}`,
    `C ${pt(0.41, 0)}, ${pt(0.38, 0.045)}, ${pt(0.355, 0.08)}`,
    `C ${pt(0.325, 0.125)}, ${pt(0.37, 0.195)}, ${pt(0.5, 0.195)}`,
    `C ${pt(0.63, 0.195)}, ${pt(0.675, 0.125)}, ${pt(0.645, 0.08)}`,
    `C ${pt(0.62, 0.045)}, ${pt(0.59, 0)}, ${pt(0.63, 0)}`,
    `L ${pt(1, 0)}`,
  ].join(' ');
}

function buildPiecePath(spec: PieceSpec): string {
  const x0 = spec.qx;
  const y0 = spec.qy;
  const x1 = x0 + QUAD;
  const y1 = y0 + QUAD;
  const [top, right, bottom, left] = spec.edges;
  return [
    `M ${x0} ${y0}`,
    edgePath(x0, y0, x1, y0, top),
    edgePath(x1, y0, x1, y1, right),
    edgePath(x1, y1, x0, y1, bottom),
    edgePath(x0, y1, x0, y0, left),
    'Z',
  ].join(' ');
}

const PIECE_PATHS: Record<PieceId, string> = {
  tl: buildPiecePath(PIECE_SPECS[0]!),
  tr: buildPiecePath(PIECE_SPECS[1]!),
  bl: buildPiecePath(PIECE_SPECS[2]!),
  br: buildPiecePath(PIECE_SPECS[3]!),
};

const PIECE_SPECS_BY_ID: Record<PieceId, PieceSpec> = {
  tl: PIECE_SPECS[0]!,
  tr: PIECE_SPECS[1]!,
  bl: PIECE_SPECS[2]!,
  br: PIECE_SPECS[3]!,
};

function findTouchById(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i++) {
    const touch = list.item(i);
    if (touch && touch.identifier === id) return touch;
  }
  return null;
}

interface PieceState {
  x: number;
  y: number;
  locked: boolean;
}

function solvedPosition(spec: PieceSpec): { x: number; y: number } {
  return {
    x: BOARD_X + spec.qx - PAD,
    y: BOARD_Y + spec.qy - PAD,
  };
}

function clampPosition(spec: PieceSpec, x: number, y: number): { x: number; y: number } {
  const minX = EDGE_MARGIN - spec.bounds.minX;
  const maxX = STAGE_W - EDGE_MARGIN - spec.bounds.maxX;
  const minY = EDGE_MARGIN - spec.bounds.minY;
  const maxY = STAGE_H - EDGE_MARGIN - spec.bounds.maxY;
  return {
    x: Math.min(maxX, Math.max(minX, x)),
    y: Math.min(maxY, Math.max(minY, y)),
  };
}

function createInitialState(jitter = false): Record<PieceId, PieceState> {
  const next = {} as Record<PieceId, PieceState>;
  for (const spec of PIECE_SPECS) {
    const solved = solvedPosition(spec);
    const jx = jitter ? (Math.random() - 0.5) * 32 : 0;
    const jy = jitter ? (Math.random() - 0.5) * 32 : 0;
    const clamped = clampPosition(
      spec,
      solved.x + spec.scatterOffset.dx + jx,
      solved.y + spec.scatterOffset.dy + jy,
    );
    next[spec.id] = { x: clamped.x, y: clamped.y, locked: false };
  }
  return next;
}

export function VitJigsawPuzzle() {
  const clipBaseId = useId().replace(/:/g, '');
  const boardRef = useRef<HTMLDivElement>(null);
  const [pieces, setPieces] = useState<Record<PieceId, PieceState>>(() => createInitialState(false));
  const [draggingId, setDraggingId] = useState<PieceId | null>(null);
  const [nearTargetId, setNearTargetId] = useState<PieceId | null>(null);
  const [zOrder, setZOrder] = useState<PieceId[]>(['tl', 'tr', 'bl', 'br']);
  const [completeReady, setCompleteReady] = useState(false);

  const dragRef = useRef<{
    id: PieceId;
    pointerId: number;
    pointerType: string;
    touchId: number | null;
    grabOffsetX: number;
    grabOffsetY: number;
    scaleX: number;
    scaleY: number;
  } | null>(null);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  const lockedCount = PIECE_SPECS.filter((spec) => pieces[spec.id].locked).length;
  const isComplete = lockedCount === PIECE_SPECS.length;
  const showCompleteImage = isComplete && completeReady;

  useEffect(() => {
    return () => {
      cleanupDragRef.current?.();
      cleanupDragRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!isComplete) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setCompleteReady(true), reduced ? 0 : 170);
    return () => window.clearTimeout(timer);
  }, [isComplete]);

  function bringToFront(id: PieceId) {
    setZOrder((prev) => (prev[prev.length - 1] === id ? prev : [...prev.filter((item) => item !== id), id]));
  }

  function isWithinSnap(spec: PieceSpec, x: number, y: number): boolean {
    const solved = solvedPosition(spec);
    return Math.hypot(x - solved.x, y - solved.y) <= SNAP_DISTANCE;
  }

  function updateDragPosition(clientX: number, clientY: number) {
    const drag = dragRef.current;
    if (!drag) return;
    const spec = PIECE_SPECS_BY_ID[drag.id];
    const rect = boardRef.current?.getBoundingClientRect();
    const scaleX = rect && rect.width > 0 ? STAGE_W / rect.width : drag.scaleX;
    const scaleY = rect && rect.height > 0 ? STAGE_H / rect.height : drag.scaleY;
    const rectLeft = rect?.left ?? 0;
    const rectTop = rect?.top ?? 0;
    const nextX = (clientX - rectLeft) * scaleX - drag.grabOffsetX;
    const nextY = (clientY - rectTop) * scaleY - drag.grabOffsetY;
    const clamped = clampPosition(spec, nextX, nextY);

    setPieces((prev) => {
      const current = prev[spec.id];
      if (current.x === clamped.x && current.y === clamped.y) return prev;
      return {
        ...prev,
        [spec.id]: { ...current, x: clamped.x, y: clamped.y },
      };
    });
    setNearTargetId(isWithinSnap(spec, clamped.x, clamped.y) ? spec.id : null);
  }

  function endDrag() {
    const drag = dragRef.current;
    if (!drag) return;
    cleanupDragRef.current?.();
    cleanupDragRef.current = null;
    try {
      if (boardRef.current?.hasPointerCapture?.(drag.pointerId)) {
        boardRef.current.releasePointerCapture(drag.pointerId);
      }
    } catch {
      // Ignore if pointer capture is already released.
    }
    dragRef.current = null;
    setDraggingId(null);
    setNearTargetId(null);

    const spec = PIECE_SPECS_BY_ID[drag.id];
    setPieces((prev) => {
      const current = prev[spec.id];
      if (current.locked) return prev;
      if (isWithinSnap(spec, current.x, current.y)) {
        const solved = solvedPosition(spec);
        return {
          ...prev,
          [spec.id]: { x: solved.x, y: solved.y, locked: true },
        };
      }
      return prev;
    });
  }

  function handlePointerDown(event: PointerEvent<Element>, spec: PieceSpec) {
    if (pieces[spec.id].locked) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (dragRef.current && event.pointerType === 'touch' && !event.isPrimary) return;

    event.preventDefault();
    event.stopPropagation();
    cleanupDragRef.current?.();
    cleanupDragRef.current = null;

    try {
      // Capture on the stable HTML board container rather than the SVG <path>, whose
      // z-index/transform/animation change on drag start can drop capture on mobile WebKit.
      boardRef.current?.setPointerCapture?.(event.pointerId);
    } catch {
      // Window listeners below continue tracking even if pointer capture is unavailable.
    }

    const rect = boardRef.current?.getBoundingClientRect();
    const scaleX = rect && rect.width > 0 ? STAGE_W / rect.width : 1;
    const scaleY = rect && rect.height > 0 ? STAGE_H / rect.height : 1;
    const rectLeft = rect?.left ?? 0;
    const rectTop = rect?.top ?? 0;

    const current = pieces[spec.id];
    dragRef.current = {
      id: spec.id,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      touchId: null,
      grabOffsetX: (event.clientX - rectLeft) * scaleX - current.x,
      grabOffsetY: (event.clientY - rectTop) * scaleY - current.y,
      scaleX,
      scaleY,
    };

    const onWindowPointerMove = (e: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      if (e.cancelable) e.preventDefault();
      updateDragPosition(e.clientX, e.clientY);
    };

    const onWindowPointerEnd = (e: globalThis.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== e.pointerId) return;
      endDrag();
    };

    const onWindowTouchStart = (e: globalThis.TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerType !== 'touch' || drag.touchId !== null) return;
      const touch = e.changedTouches.item(0);
      if (touch) drag.touchId = touch.identifier;
    };

    const onWindowTouchMove = (e: globalThis.TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerType !== 'touch') return;
      if (e.cancelable) e.preventDefault();
      const touch =
        drag.touchId !== null
          ? findTouchById(e.touches, drag.touchId) ?? findTouchById(e.changedTouches, drag.touchId)
          : e.touches.item(0);
      if (touch) {
        drag.touchId = touch.identifier;
        updateDragPosition(touch.clientX, touch.clientY);
      }
    };

    const onWindowTouchEnd = (e: globalThis.TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerType !== 'touch') return;
      if (drag.touchId !== null) {
        if (!findTouchById(e.changedTouches, drag.touchId)) return;
      } else if (e.touches.length > 0) {
        return;
      }
      endDrag();
    };

    const onWindowBlur = () => {
      endDrag();
    };

    window.addEventListener('pointermove', onWindowPointerMove, { passive: false });
    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
    window.addEventListener('touchstart', onWindowTouchStart, { passive: true });
    window.addEventListener('touchmove', onWindowTouchMove, { passive: false });
    window.addEventListener('touchend', onWindowTouchEnd);
    window.addEventListener('touchcancel', onWindowTouchEnd);
    window.addEventListener('blur', onWindowBlur);

    cleanupDragRef.current = () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('touchstart', onWindowTouchStart);
      window.removeEventListener('touchmove', onWindowTouchMove);
      window.removeEventListener('touchend', onWindowTouchEnd);
      window.removeEventListener('touchcancel', onWindowTouchEnd);
      window.removeEventListener('blur', onWindowBlur);
    };

    setDraggingId(spec.id);
    setNearTargetId(isWithinSnap(spec, current.x, current.y) ? spec.id : null);
    bringToFront(spec.id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>, spec: PieceSpec) {
    const current = pieces[spec.id];
    if (current.locked) return;

    const step = event.shiftKey ? 12 : 36;
    let dx = 0;
    let dy = 0;
    if (event.key === 'ArrowLeft') dx = -step;
    else if (event.key === 'ArrowRight') dx = step;
    else if (event.key === 'ArrowUp') dy = -step;
    else if (event.key === 'ArrowDown') dy = step;
    else if ((event.key === 'Enter' || event.key === ' ') && isWithinSnap(spec, current.x, current.y)) {
      event.preventDefault();
      const solved = solvedPosition(spec);
      setPieces((prev) => ({ ...prev, [spec.id]: { x: solved.x, y: solved.y, locked: true } }));
      return;
    } else {
      return;
    }

    event.preventDefault();
    bringToFront(spec.id);
    const next = clampPosition(spec, current.x + dx, current.y + dy);
    if (isWithinSnap(spec, next.x, next.y)) {
      const solved = solvedPosition(spec);
      setPieces((prev) => ({ ...prev, [spec.id]: { x: solved.x, y: solved.y, locked: true } }));
    } else {
      setPieces((prev) => ({ ...prev, [spec.id]: { ...current, x: next.x, y: next.y } }));
    }
  }

  function resetPuzzle() {
    cleanupDragRef.current?.();
    cleanupDragRef.current = null;
    dragRef.current = null;
    setDraggingId(null);
    setNearTargetId(null);
    setCompleteReady(false);
    setZOrder(['tl', 'tr', 'bl', 'br']);
    setPieces(createInitialState(true));
  }

  return (
    <div className="vit-jigsaw-zone" role="region" aria-label="VIT campus jigsaw puzzle">
      <div
        ref={boardRef}
        className={`vit-jigsaw-board${isComplete ? ' is-complete' : ''}${nearTargetId ? ' has-near-target' : ''}${draggingId ? ' is-dragging' : ''}`}
      >
        {/* Minimal neo-brutalist corner ticks marking where the square assembles */}
        <div
          className="vit-jigsaw-target"
          aria-hidden="true"
          style={{
            left: `${(BOARD_X / STAGE_W) * 100}%`,
            top: `${(BOARD_Y / STAGE_H) * 100}%`,
            width: `${(BOARD_SIZE / STAGE_W) * 100}%`,
            height: `${(BOARD_SIZE / STAGE_H) * 100}%`,
          }}
        />

        {PIECE_SPECS.map((spec) => {
          const piece = pieces[spec.id];
          const isDragging = draggingId === spec.id;
          const clipId = `${clipBaseId}-${spec.id}`;
          const stackIndex = piece.locked ? 1 : 5 + zOrder.indexOf(spec.id);

          return (
            <div
              key={spec.id}
              role="button"
              tabIndex={piece.locked ? -1 : 0}
              aria-label={`${spec.label} VIT illustration puzzle piece${piece.locked ? ', placed' : ', drag to assemble'}`}
              data-piece={spec.id}
              data-locked={piece.locked}
              data-dragging={isDragging}
              className="vit-jigsaw-piece"
              onKeyDown={(event) => handleKeyDown(event, spec)}
              style={
                {
                  left: `${(piece.x / STAGE_W) * 100}%`,
                  top: `${(piece.y / STAGE_H) * 100}%`,
                  width: `${(BOX_SIZE / STAGE_W) * 100}%`,
                  height: `${(BOX_SIZE / STAGE_H) * 100}%`,
                  zIndex: isDragging ? 30 : stackIndex,
                  '--float-delay': spec.floatDelay,
                  '--float-duration': spec.floatDuration,
                  '--tilt': `${piece.locked || isDragging ? 0 : spec.scatterOffset.tilt}deg`,
                } as CSSProperties
              }
            >
              <div className="vit-jigsaw-float">
                <svg
                  className="vit-jigsaw-svg"
                  viewBox={`${spec.qx - PAD} ${spec.qy - PAD} ${BOX_SIZE} ${BOX_SIZE}`}
                  aria-hidden="true"
                >
                  <defs>
                    <clipPath id={clipId}>
                      <path d={PIECE_PATHS[spec.id]} />
                    </clipPath>
                  </defs>

                  <g clipPath={`url(#${clipId})`}>
                    <image
                      href="/landing/vit-illustration.jpg"
                      x="0"
                      y="0"
                      width={BOARD_SIZE}
                      height={BOARD_SIZE}
                      preserveAspectRatio="none"
                    />
                  </g>

                  {!showCompleteImage && (
                    <path
                      d={PIECE_PATHS[spec.id]}
                      className="vit-jigsaw-outline"
                      fill="none"
                    />
                  )}

                  {!piece.locked && (
                    <path
                      d={PIECE_PATHS[spec.id]}
                      className="vit-jigsaw-hit"
                      fill="transparent"
                      onPointerDown={(event) => handlePointerDown(event, spec)}
                    />
                  )}
                </svg>
              </div>
            </div>
          );
        })}

        {showCompleteImage && (
          <div
            className="vit-jigsaw-completed-wrap"
            style={{
              left: `${(BOARD_X / STAGE_W) * 100}%`,
              top: `${(BOARD_Y / STAGE_H) * 100}%`,
              width: `${(BOARD_SIZE / STAGE_W) * 100}%`,
              height: `${(BOARD_SIZE / STAGE_H) * 100}%`,
            }}
          >
            <img
              src="/landing/vit-illustration.jpg"
              alt="Completed VIT Vellore campus illustration"
              className="vit-jigsaw-completed-img"
              draggable={false}
            />
          </div>
        )}
      </div>

      <div className="vit-jigsaw-footer">
        <button
          type="button"
          className="vit-jigsaw-reset"
          onClick={resetPuzzle}
          aria-label={isComplete ? 'Replay puzzle' : 'Reset puzzle'}
        >
          <RotateCcw aria-hidden="true" />
          <span>{isComplete ? 'Replay' : 'Reset'}</span>
        </button>
      </div>
    </div>
  );
}
