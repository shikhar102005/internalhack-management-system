import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.tsx';
import { saveStoredSession } from '../lib/api.ts';

function mockBoundingBox(el: Element, width = 1360, height = 1260) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  });
}

describe('Landing navigation & interactive VIT jigsaw puzzle', () => {
  beforeEach(() => {
    saveStoredSession(null);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/auth/config')) {
        return Response.json({
          googleEnabled: true,
          restrictToVitDomains: true,
          allowedDomains: ['vitstudent.ac.in', 'vit.ac.in'],
        });
      }
      if (url.includes('/api/v1/hostel/requests')) return Response.json({ requests: [] });
      if (url.includes('/api/v1/notifications')) return Response.json({ notifications: [] });
      return Response.json({});
    });
  });

  afterEach(() => {
    saveStoredSession(null);
  });

  it('navigates directly to /dashboard without yellow doodle flash when Dashboard is clicked', async () => {
    saveStoredSession({
      accessToken: 'tok',
      refreshToken: 'ref',
      user: { id: 'u1', vitEmail: 'aarav@vitstudent.ac.in', fullName: 'Aarav Sharma', role: 'STUDENT' },
    });

    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    const dashboardLink = within(primaryNav).getByRole('link', { name: 'Dashboard' });
    expect(dashboardLink).toHaveAttribute('href', '/dashboard');

    fireEvent.click(dashboardLink);
    expect(container.querySelector('.nav-doodle')).toBeNull();
    expect(await screen.findByRole('heading', { name: /^welcome aarav$/i })).toBeInTheDocument();
  });

  it('uses existing auth redirect flow to /login when signed-out user clicks Dashboard', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    fireEvent.click(within(primaryNav).getByRole('link', { name: 'Dashboard' }));
    expect(container.querySelector('.nav-doodle')).toBeNull();
    expect(await screen.findByRole('button', { name: /sign in with google/i })).toBeInTheDocument();
  });

  it('surfaces a visible error message on LoginPage instead of silently failing when OAuth URL fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 'SERVICE_UNAVAILABLE',
            message: 'Supabase Auth is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.',
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    const button = await screen.findByRole('button', { name: /sign in with google/i });
    fireEvent.click(button);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Supabase Auth is not configured/i);
    expect(screen.getByRole('button', { name: /sign in with google/i })).toBeEnabled();
  });

  it('replaces the yellow dashboard menu with a 2x2 curved jigsaw puzzle that supports drag, snap, completion, and reset', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(container.querySelector('.late-menu')).toBeNull();
    const puzzleRegion = screen.getByRole('region', { name: 'VIT campus jigsaw puzzle' });
    expect(puzzleRegion).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Recent updates' })).toBeInTheDocument();

    const board = puzzleRegion.querySelector('.vit-jigsaw-board')!;
    mockBoundingBox(board, 680, 630); // half-size scale (2x logical coordinates)

    const pieceIds = ['tl', 'tr', 'bl', 'br'] as const;
    const expectedSolvedDelta: Record<(typeof pieceIds)[number], [number, number]> = {
      tl: [145, 75],
      tr: [-130, 55],
      bl: [130, -90],
      br: [-125, -105],
    };

    for (const id of pieceIds) {
      const piece = puzzleRegion.querySelector(`[data-piece="${id}"]`)!;
      expect(piece).toHaveAttribute('data-locked', 'false');
      expect(piece).toHaveAttribute('data-dragging', 'false');

      const clipPathD = piece.querySelector('clipPath path')!.getAttribute('d')!;
      expect(clipPathD).toContain(' C ');

      const img = piece.querySelector('image')!;
      expect(img).toHaveAttribute('href', '/landing/vit-illustration.jpg');
    }

    // Drag each piece using alternating mouse and touch pointer events with forgiving snap offset (+12px)
    for (let idx = 0; idx < pieceIds.length; idx++) {
      const id = pieceIds[idx]!;
      const piece = puzzleRegion.querySelector(`[data-piece="${id}"]`)!;
      const hit = piece.querySelector('.vit-jigsaw-hit')!;
      const [dxLogical, dyLogical] = expectedSolvedDelta[id];
      const pointerType = idx % 2 === 0 ? 'mouse' : 'touch';

      fireEvent.pointerDown(hit, { pointerId: idx + 1, pointerType, button: 0, clientX: 200, clientY: 200 });
      expect(piece).toHaveAttribute('data-dragging', 'true');

      // Board is 680x630 for 1360x1260 logical space -> 1px = 2 logical units
      fireEvent.pointerMove(hit, {
        pointerId: idx + 1,
        pointerType,
        clientX: 200 + dxLogical / 2 + 12,
        clientY: 200 + dyLogical / 2 - 10,
      });
      fireEvent.pointerUp(hit, {
        pointerId: idx + 1,
        pointerType,
        clientX: 200 + dxLogical / 2 + 12,
        clientY: 200 + dyLogical / 2 - 10,
      });

      expect(piece).toHaveAttribute('data-dragging', 'false');
      expect(piece).toHaveAttribute('data-locked', 'true');
    }

    const completedImg = await screen.findByAltText('Completed VIT Vellore campus illustration');
    expect(completedImg).toHaveAttribute('src', '/landing/vit-illustration.jpg');

    const replayBtn = screen.getByRole('button', { name: 'Replay puzzle' });
    fireEvent.click(replayBtn);

    expect(screen.queryByAltText('Completed VIT Vellore campus illustration')).toBeNull();
    for (const id of pieceIds) {
      expect(puzzleRegion.querySelector(`[data-piece="${id}"]`)).toHaveAttribute('data-locked', 'false');
    }
  });
});
