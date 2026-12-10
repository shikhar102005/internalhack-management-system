import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveStoredSession } from '../lib/api.ts';
import { UtilitiesPage } from '../pages/UtilitiesPage.tsx';
import { PageLogButton, PageLogProvider } from '../components/PageLog.tsx';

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
  return render(<MemoryRouter initialEntries={['/dashboard/utilities' + view]}>
    <PageLogProvider page="/dashboard/utilities"><PageLogButton /><UtilitiesPage /></PageLogProvider>
  </MemoryRouter>);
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

    expect(await screen.findByText('Confirmed', { exact: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log' }));
    expect(within(screen.getByRole('dialog')).getByText('Return confirmed. Both reports are resolved.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found/matches/match-1',
      expect.objectContaining({ method: 'PATCH', body: '{"status":"CONFIRMED"}' }));
  });

  it('opens the contact form on another student’s Lost & Found report and sends a message', async () => {
    const openReport = {
      id: 'lost-2', kind: 'LOST', title: 'JBL Live Pro 2 TWS', description: 'Black charging case near TT',
      category: 'ELECTRONICS', status: 'OPEN', locationNote: 'Around TT', reporter: other,
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) =>
      path === api + '/lost-found/lost-2/contact' ? json({ sent: true, alreadySent: false }, 201) : json({ items: [openReport] }));

    renderUtilities();
    expect(await screen.findByText('Status: Open')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Contact reporter' }));

    const form = screen.getByRole('form', { name: 'Send message' });
    expect(within(form).getByText(`Your message and VIT email go privately to ${other.fullName} in Alerts & Account.`)).toBeInTheDocument();
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'Found near TT block.' } });
    fireEvent.submit(form);

    expect(await screen.findByText('Message sent', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found/lost-2/contact',
      expect.objectContaining({ method: 'POST', body: '{"message":"Found near TT block."}' }));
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
      if (String(path).startsWith('/api/v1/services/directory?source=vit&category=LIBRARY')) {
        return json({
          facilities: [{
            id: 'lib-1', name: 'Periyar Central Library', category: 'LIBRARY',
            locationText: 'Central Lawn', openHours: '8:00 AM - 12:00 AM',
            isAvailable: true, building: { id: 'b1', code: 'LIB', name: 'Central Library' },
            aliases: ['PCL'],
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
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/services/directory?source=vit&category=LIBRARY', expect.anything());
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'PCL' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('heading', { name: 'Periyar Central Library' })).toBeInTheDocument();
    const maps = new URL((screen.getByRole('link', { name: 'Open in Google Maps' }) as HTMLAnchorElement).href);
    expect(maps.origin + maps.pathname).toBe('https://www.google.com/maps/dir/');
    expect(maps.searchParams.get('destination')).toBe('Periyar Central Library, VIT Vellore');
    expect(maps.searchParams.get('travelmode')).toBe('walking');
  });
});
