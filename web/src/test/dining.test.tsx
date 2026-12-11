import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.tsx';
import { saveStoredSession } from '../lib/api.ts';

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="route-location">{`${location.pathname}${location.search}`}</output>;
}

describe('Dining & Credits page', () => {
  afterEach(() => {
    saveStoredSession(null);
    vi.restoreAllMocks();
  });

  it('keeps the header View Menus modal and Take me there buttons while removing per-card View menu buttons across all pages', async () => {
    saveStoredSession({
      accessToken: 'tok',
      refreshToken: 'ref',
      user: { id: 'u1', vitEmail: 'student@vitstudent.ac.in', fullName: 'Test Student', role: 'STUDENT' },
    });

    const messes = [
      {
        id: 'm1',
        name: 'Darling Special Mess',
        block: 'MH-L Block',
        type: 'SPECIAL',
        timings: { lunch: '12:00 - 14:15', dinner: '19:30 - 21:30' },
        mapPoiId: 'poi-m1',
      },
      {
        id: 'm2',
        name: 'ZENITH VEG MESS',
        block: 'MH-D Block',
        type: 'VEG',
        timings: { lunch: '12:00 - 14:15' },
      },
      {
        id: 'm3',
        name: 'Paid Mess Block A',
        block: 'MH-A Block',
        type: 'PAID',
        timings: { breakfast: '07:00 - 09:00' },
      },
      {
        id: 'm4',
        name: "Domino's Pizza",
        block: 'Near SJT',
        type: 'RESTAURANT',
        timings: { allDay: '11:00 - 22:30' },
      },
      {
        id: 'm5',
        name: 'Non-Veg Mess Annex',
        block: 'MH-K Block',
        type: 'NON_VEG',
        timings: { dinner: '19:30 - 21:30' },
      },
    ];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/v1/dining/messes')) {
        return Response.json({ messes });
      }
      if (url.includes('/api/v1/dining/menus/SPECIAL')) {
        return Response.json({
          menus: [{ id: 'menu-1', mealType: 'LUNCH', items: ['Paneer Butter Masala', 'Jeera Rice'] }],
        });
      }
      return Response.json({});
    });

    render(
      <MemoryRouter initialEntries={['/dashboard/dining']}>
        <LocationProbe />
        <AppRoutes />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Darling Special Mess')).toBeInTheDocument();
    expect(screen.getByText('MH-L Block · SPECIAL')).toBeInTheDocument();
    expect(screen.getAllByText(/lunch 12:00 - 14:15/i)).toHaveLength(2);

    // Header View Menus button remains; no per-card View menu buttons exist
    expect(screen.getByRole('button', { name: 'View Menus' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^View menu$/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Take me there/i })).toHaveLength(4);

    // Check next pagination page (Non-Veg Mess Annex) also has no per-card View menu button
    fireEvent.click(screen.getByRole('button', { name: /next mess page/i }));
    expect(await screen.findByText('Non-Veg Mess Annex')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^View menu$/i })).toBeNull();
    expect(screen.getAllByRole('button', { name: /Take me there/i })).toHaveLength(1);

    // Header View Menus still opens the fixed mess menu dialog
    fireEvent.click(screen.getByRole('button', { name: 'View Menus' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByText('Paneer Butter Masala')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();

    // Go back to page 1 and verify Take me there navigation
    fireEvent.click(screen.getByRole('button', { name: /previous mess page/i }));
    const takeMeButtons = await screen.findAllByRole('button', { name: /Take me there/i });
    fireEvent.click(takeMeButtons[0]!);
    expect(await screen.findByTestId('route-location')).toHaveTextContent('/dashboard/navigation?route=1&poi=poi-m1');
  });
});
