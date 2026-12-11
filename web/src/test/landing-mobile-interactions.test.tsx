import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DominoRun } from '../components/landing/DominoRun.tsx';
import { FluidGrid } from '../components/landing/FluidGrid.tsx';
import { VitJigsawPuzzle } from '../components/landing/VitJigsawPuzzle.tsx';

function mockBoundingBox(el: Element, rect: Partial<DOMRect>) {
  const full = {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 390,
    bottom: 844,
    width: 390,
    height: 844,
    toJSON: () => ({}),
    ...rect,
  };
  return vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(full as DOMRect);
}

const originalMatchMedia = window.matchMedia;

function mockMatchMedia(coarse = true) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: coarse ? query.includes('coarse') || query.includes('hover: none') : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('Mobile touch interactions on landing components', () => {
  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('FluidGrid continuously tracks touch movement across pointer and passive touch events and updates after scroll', () => {
    mockMatchMedia(true);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);

    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const { container } = render(<FluidGrid />);
    const svg = container.querySelector('svg')!;
    const rectSpy = mockBoundingBox(svg, { left: 0, top: 0, width: 390, height: 844 });
    const firstPath = svg.querySelector('path')!;
    const initialD = firstPath.getAttribute('d');

    const flushFrame = (dt = 16) => {
      now += dt;
      const cb = rafCallbacks.shift();
      cb?.(now);
    };

    // Start touch + touchmove continuously
    const touchStartEvent = new Event('touchstart', { bubbles: true }) as unknown as TouchEvent;
    Object.defineProperty(touchStartEvent, 'changedTouches', {
      value: { length: 1, item: (i: number) => (i === 0 ? { identifier: 0, clientX: 195, clientY: 422 } : null) },
    });
    act(() => {
      window.dispatchEvent(touchStartEvent);
      fireEvent.pointerDown(window, { pointerId: 2, pointerType: 'touch', isPrimary: true, clientX: 195, clientY: 422 });
      flushFrame(16);
      flushFrame(16);
    });

    const dAtTouchStart = firstPath.getAttribute('d');
    expect(dAtTouchStart).not.toBe(initialD);

    // Simulate browser firing pointercancel on scroll start while TouchEvents continue streaming
    rectSpy.mockReturnValue({
      x: 0, y: -200, left: 0, top: -200, right: 390, bottom: 644, width: 390, height: 844, toJSON: () => ({}),
    } as DOMRect);

    const touchMoveEvent = new Event('touchmove', { bubbles: true }) as unknown as TouchEvent;
    Object.defineProperty(touchMoveEvent, 'touches', {
      value: { length: 1, item: (i: number) => (i === 0 ? { identifier: 0, clientX: 300, clientY: 200 } : null) },
    });
    Object.defineProperty(touchMoveEvent, 'changedTouches', {
      value: { length: 1, item: (i: number) => (i === 0 ? { identifier: 0, clientX: 300, clientY: 200 } : null) },
    });

    act(() => {
      window.dispatchEvent(new Event('scroll'));
      fireEvent.pointerCancel(window, { pointerId: 2, pointerType: 'touch' });
      window.dispatchEvent(touchMoveEvent);
      flushFrame(16);
      flushFrame(16);
    });

    const dAfterMove = firstPath.getAttribute('d');
    expect(dAfterMove).not.toBe(dAtTouchStart);

    const touchEndEvent = new Event('touchend', { bubbles: true }) as unknown as TouchEvent;
    Object.defineProperty(touchEndEvent, 'changedTouches', {
      value: { length: 1, item: (i: number) => (i === 0 ? { identifier: 0, clientX: 300, clientY: 200 } : null) },
    });
    act(() => {
      now += 200;
      window.dispatchEvent(touchEndEvent);
      flushFrame(16);
    });
  });

  it('DominoRun triggers exact piece + subsequent dominoes on touch tap, ignores scroll drags, and prevents synthetic double-trigger', () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    const { container } = render(<DominoRun color="yellow" onComplete={onComplete} />);
    const buttons = Array.from(container.querySelectorAll('button.domino'));
    expect(buttons).toHaveLength(5);

    // Scroll drag (>10px move) on domino 0 should NOT trigger any domino
    fireEvent.pointerDown(buttons[0]!, { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 50 });
    fireEvent.pointerUp(buttons[0]!, { pointerId: 1, pointerType: 'touch', clientX: 50, clientY: 85 });
    fireEvent.click(buttons[0]!);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(buttons.map((b) => b.getAttribute('data-fallen'))).toEqual(['false', 'false', 'false', 'false', 'false']);

    // Tap domino 2 (index 2) -> falls 2, 3, 4; leaves 0, 1 upright; ignores synthetic click/pointerenter
    fireEvent.pointerDown(buttons[2]!, { pointerId: 2, pointerType: 'touch', clientX: 50, clientY: 120 });
    fireEvent.pointerUp(buttons[2]!, { pointerId: 2, pointerType: 'touch', clientX: 52, clientY: 122 });
    fireEvent.pointerEnter(buttons[0]!, { pointerId: 1, pointerType: 'mouse' });
    fireEvent.click(buttons[0]!);

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(buttons.map((b) => b.getAttribute('data-fallen'))).toEqual(['false', 'false', 'true', 'true', 'true']);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('VitJigsawPuzzle drags continuously on window pointermove beyond piece bounds and preserves grab offset', () => {
    render(<VitJigsawPuzzle />);
    const board = document.querySelector('.vit-jigsaw-board')!;
    mockBoundingBox(board, { left: 20, top: 100, width: 680, height: 630 });

    const tlPiece = document.querySelector('[data-piece="tl"]') as HTMLElement;
    const hit = tlPiece.querySelector('.vit-jigsaw-hit')!;
    const initialLeft = parseFloat(tlPiece.style.left);
    const initialTop = parseFloat(tlPiece.style.top);

    fireEvent.pointerDown(hit, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: 120, clientY: 200 });
    expect(tlPiece).toHaveAttribute('data-dragging', 'true');
    // Offset preserved immediately on pointerdown (no sudden jump)
    expect(parseFloat(tlPiece.style.left)).toBeCloseTo(initialLeft, 2);
    expect(parseFloat(tlPiece.style.top)).toBeCloseTo(initialTop, 2);

    // Move pointer via window (simulating finger leaving original hit area)
    fireEvent.pointerMove(window, { pointerId: 7, pointerType: 'touch', clientX: 150, clientY: 230 });
    const movedLeft = parseFloat(tlPiece.style.left);
    const movedTop = parseFloat(tlPiece.style.top);
    expect(movedLeft).toBeGreaterThan(initialLeft);
    expect(movedTop).toBeGreaterThan(initialTop);

    // Continue moving far across the board in a single uninterrupted drag
    fireEvent.pointerMove(window, { pointerId: 7, pointerType: 'touch', clientX: 120 + 145 / 2, clientY: 200 + 75 / 2 });
    fireEvent.pointerUp(window, { pointerId: 7, pointerType: 'touch', clientX: 120 + 145 / 2, clientY: 200 + 75 / 2 });

    expect(tlPiece).toHaveAttribute('data-dragging', 'false');
    expect(tlPiece).toHaveAttribute('data-locked', 'true');
    expect(screen.getByRole('button', { name: 'Reset puzzle' })).toBeInTheDocument();
  });
});
