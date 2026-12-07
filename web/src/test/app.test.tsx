import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App.tsx';
import { CAMPUS_MAP_URL } from '../lib/constants.ts';

function mockApiFetch() {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    const okJson = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    if (url.includes('/api/v1/navigation/config')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        embedMode: 'iframe',
        allowPermissions: ['geolocation', 'fullscreen'],
        features: ['3D Campus Model'],
      });
    }
    if (url.includes('/api/v1/navigation/buildings/PRP/floors')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        building: {
          id: 'b1',
          code: 'PRP',
          name: 'Pearl Research Park',
          floors: [
            {
              floorNumber: 0,
              label: 'Ground Floor',
              nodes: [
                { id: 'n1', code: 'PRP-MAIN-ENT', label: 'Main Entrance', type: 'ENTRANCE', x: 100, y: 400 },
                { id: 'n2', code: 'PRP-214', label: 'Classroom PRP-214', type: 'ROOM', x: 850, y: 280 },
              ],
            },
          ],
        },
      });
    }
    if (url.includes('/api/v1/navigation/buildings')) {
      return okJson({
        mapUrl: CAMPUS_MAP_URL,
        buildings: [
          { id: 'b1', code: 'PRP', name: 'Pearl Research Park', floors: [] },
        ],
      });
    }
    if (url.includes('/api/v1/dining/messes')) {
      return okJson({ messes: [] });
    }
    if (url.includes('/api/v1/services/laundry')) {
      return okJson({ facilities: [] });
    }
    if (url.includes('/api/v1/events')) {
      return okJson({ events: [], meetups: [] });
    }
    if (url.includes('/api/v1/transport/routes')) {
      return okJson({ routes: [] });
    }
    return okJson({});
  });
}

describe('VIT Campus Hub Navigation & Dashboard Integration', () => {
  beforeEach(() => {
    mockApiFetch();
  });

  it('opens vit-map.vercel.app embedded directly when Navigation is clicked on the landing page', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await screen.findByText('API Connected');
    const navTrigger = screen.getByRole('link', { name: /^open navigation$/i });
    fireEvent.click(navTrigger);

    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    expect(frame).toBeInTheDocument();
    expect(frame).toHaveAttribute('src', 'https://vit-map.vercel.app');
    expect(frame).toHaveAttribute('allow', expect.stringContaining('geolocation'));
  });

  it('opens vit-map.vercel.app when clicking Navigation from inside the dashboard', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AppRoutes />
      </MemoryRouter>
    );

    await screen.findByText(/no mess records loaded/i);
    const navLink = screen.getAllByRole('link', { name: /^navigation/i })[0]!;
    fireEvent.click(navLink);

    const frame = await screen.findByTitle('VIT Map - Vellore campus');
    expect(frame).toHaveAttribute('src', 'https://vit-map.vercel.app');

    const newTab = screen.getByRole('link', { name: /open in new tab/i });
    expect(newTab).toHaveAttribute('href', 'https://vit-map.vercel.app');
  });

  it('keeps Indoor A* Assist closed by default and loads buildings on demand', async () => {
    render(
      <MemoryRouter initialEntries={['/dashboard/navigation']}>
        <AppRoutes />
      </MemoryRouter>
    );

    expect(screen.queryByRole('heading', { name: /indoor floor a\* assist/i })).not.toBeInTheDocument();

    const assistBtn = screen.getByRole('button', { name: /indoor a\* assist/i });
    fireEvent.click(assistBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /indoor floor a\* assist/i })).toBeInTheDocument();
    });
  });
});
