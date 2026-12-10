import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveStoredSession } from '../lib/api.ts';
import { UtilitiesPage } from '../pages/UtilitiesPage.tsx';

const api = '/api/v1/utilities';
const own = { id: 'student', fullName: 'Test Student' };
const other = { id: 'peer', fullName: 'Test Peer' };
const report = {
  id: 'lost-1', kind: 'LOST', title: 'Blue notebook', description: 'Notebook near the library',
  category: 'BOOKS', status: 'MATCHED', locationNote: 'Library', reporter: own, pendingMatches: 1,
};
const item = {
  id: 'listing-1', title: 'Arduino kit', description: 'A starter kit for exchange',
  priceInr: 0, isExchange: true, category: 'ELECTRONICS', condition: 'LIKE_NEW', status: 'AVAILABLE', seller: other,
};
const project = {
  id: 'project-1', title: 'Accessibility map', description: 'Mapping campus entrances', domain: 'DESIGN',
  skillsNeeded: ['Figma', 'Mapping'], teamSizeMax: 4, isOpen: true, author: other, _count: { interests: 0 },
};

function renderUtilities(view = '') {
  saveStoredSession({
    accessToken: 'test-token', refreshToken: 'test-refresh',
    user: { ...own, vitEmail: 'test@vitstudent.ac.in', role: 'STUDENT' },
  });
  return render(<MemoryRouter initialEntries={['/dashboard/utilities' + view]}><UtilitiesPage /></MemoryRouter>);
}

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => saveStoredSession(null));

describe('Student Utilities', () => {
  it('reviews a match and confirms the return from the report card', async () => {
    let confirmed = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      if (path === api + '/lost-found/matches/match-1') {
        confirmed = true;
        return json({});
      }
      if (path === api + '/lost-found/lost-1/matches') return json({ matches: [{
        id: 'match-1', status: confirmed ? 'CONFIRMED' : 'PENDING', score: 0.88, lostItem: report,
        foundItem: { ...report, id: 'found-1', title: 'Found notebook', reporter: other },
      }] });
      return json({ items: [{ ...report, status: confirmed ? 'RESOLVED' : 'MATCHED' }] });
    });

    renderUtilities();
    fireEvent.click(await screen.findByRole('button', { name: 'Review matches (1)' }));
    expect(await screen.findByText('88% match score')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm return' }));

    expect(await screen.findByText('Return confirmed. Both reports are resolved.')).toBeInTheDocument();
    expect(await screen.findByText('Confirmed', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found/matches/match-1',
      expect.objectContaining({ method: 'PATCH', body: '{"status":"CONFIRMED"}' }));
  });

  it('sends an inquiry from an exchange listing and updates the card', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) =>
      path === api + '/marketplace/listing-1/inquire' ? json({ sent: true }, 201) : json({ items: [item] }));

    renderUtilities('?view=marketplace');
    expect(await screen.findByText('Exchange', { exact: true, selector: 'strong' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Contact seller' }));
    const form = screen.getByRole('form', { name: 'Send inquiry' });
    expect(within(form).getByText('Your message and VIT email go privately to the seller.')).toBeInTheDocument();
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'Interested in a swap.' } });
    fireEvent.submit(form);

    expect(await screen.findByText('Inquiry sent', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/marketplace/listing-1/inquire',
      expect.objectContaining({ method: 'POST', body: '{"message":"Interested in a swap."}' }));
  });

  it('finds a project by skill and prevents duplicate applications in the UI', async () => {
    let applied = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      if (path === api + '/collaborators/project-1/interest') {
        applied = true;
        return json({}, 201);
      }
      return json({ posts: [
        { ...project, hasApplied: applied },
        { ...project, id: 'other-project', title: 'Robotics club', skillsNeeded: ['CAD'] },
      ] });
    });
    renderUtilities('?view=collaborators');
    expect(await screen.findByRole('heading', { name: 'Robotics club' })).toBeInTheDocument();
    const search = screen.getByRole('form', { name: 'Search Collaborators' });
    fireEvent.change(within(search).getByRole('searchbox'), { target: { value: 'figma' } });
    fireEvent.submit(search);
    expect(screen.queryByRole('heading', { name: 'Robotics club' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Express interest' }));
    const form = screen.getByRole('form', { name: 'Send application' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'I can help with design.' } });
    fireEvent.submit(form);

    expect(await screen.findByText('Application sent', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/collaborators/project-1/interest',
      expect.objectContaining({ method: 'POST', body: '{"message":"I can help with design.","shareContact":true}' }));
  });

  it('browses and filters the campus directory inside Utilities', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      if (String(path).startsWith('/api/v1/services/directory?category=LIBRARY')) {
        return json({
          facilities: [{
            id: 'lib-1', name: 'Periyar Central Library', category: 'LIBRARY',
            locationText: 'Central Lawn', openHours: '8:00 AM - 12:00 AM',
            isAvailable: true, building: { id: 'b1', code: 'LIB', name: 'Central Library' },
          }],
        });
      }
      return json({
        facilities: [
          {
            id: 'cafe-1', name: 'DC Bakery', category: 'CAFE',
            locationText: 'Foodys Lawn', openHours: '8:00 AM - 9:00 PM',
            isAvailable: true, building: null,
          },
          {
            id: 'lib-1', name: 'Periyar Central Library', category: 'LIBRARY',
            locationText: 'Central Lawn', openHours: '8:00 AM - 12:00 AM',
            isAvailable: true, building: { id: 'b1', code: 'LIB', name: 'Central Library' },
          },
        ],
      });
    });

    renderUtilities('?view=directory');
    expect(await screen.findByRole('heading', { name: 'DC Bakery' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Periyar Central Library' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();

    fireEvent.change(screen.getByRole('combobox', { name: 'Category' }), { target: { value: 'LIBRARY' } });
    expect(await screen.findByRole('heading', { name: 'Periyar Central Library' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'DC Bakery' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/services/directory?category=LIBRARY', expect.anything());
  });
});
