import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveStoredSession } from '../lib/api.ts';
import { UtilitiesPage } from '../pages/UtilitiesPage.tsx';
import { NotificationsPage } from '../pages/NotificationsPage.tsx';
import { PageLogButton, PageLogProvider } from '../components/PageLog.tsx';

const api = '/api/v1/utilities';
const own = { id: 'student', fullName: 'Test Student' };
const other = { id: 'peer', fullName: 'Test Peer' };
const report = {
  id: 'lost-1', kind: 'LOST', title: 'Blue notebook', description: 'Notebook near the library',
  category: 'BOOKS', status: 'MATCHED', locationNote: 'Library', reporter: own, pendingMatches: 1,
};
const project = {
  id: 'project-1', title: 'Accessibility map', description: 'Mapping campus entrances', domain: 'DESIGN',
  skillsNeeded: ['Figma', 'Mapping'], teamSizeMax: 4, isOpen: true, author: other, _count: { interests: 0 },
};

function signIn() {
  saveStoredSession({
    accessToken: 'test-token', refreshToken: 'test-refresh',
    user: { ...own, vitEmail: 'test@vitstudent.ac.in', role: 'STUDENT' },
  });
}

function renderUtilities(view = '') {
  signIn();
  return render(<MemoryRouter initialEntries={['/dashboard/utilities' + view]}>
    <PageLogProvider page="/dashboard/utilities"><PageLogButton /><UtilitiesPage /></PageLogProvider>
  </MemoryRouter>);
}

function json(data: object, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

afterEach(() => {
  saveStoredSession(null);
  vi.unstubAllGlobals();
});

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

  it('shows the other reporter’s name, email and message in Review matches and lets the student reply', async () => {
    const thread = [{ id: 'message-1', senderId: other.id, senderName: other.fullName, senderEmail: 'peer@vitstudent.ac.in',
      message: 'Does your notebook have a blue cover?', createdAt: '2026-12-11T08:00:00Z' }];
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, opts) => {
      if (path === api + '/lost-found/matches/match-1/contact') {
        thread.push({ id: 'message-2', senderId: own.id, senderName: own.fullName, senderEmail: 'test@vitstudent.ac.in',
          message: JSON.parse(String(opts?.body)).message, createdAt: '2026-12-11T08:01:00Z' });
        return json({ sent: true }, 201);
      }
      if (path === api + '/lost-found/lost-1/matches') return json({ matches: [{
        id: 'match-1', status: 'PENDING', score: 0.88, lostItem: report,
        foundItem: { ...report, id: 'found-1', title: 'Found notebook', reporter: other }, messages: thread,
      }] });
      return json({ items: [report] });
    });
    renderUtilities();
    fireEvent.click(await screen.findByRole('button', { name: 'Review matches (1)' }));
    const messages = await screen.findByRole('list', { name: 'Private match messages' });
    expect(within(messages).getByText(other.fullName)).toBeInTheDocument();
    expect(within(messages).getByRole('link', { name: 'peer@vitstudent.ac.in' })).toHaveAttribute('href', 'mailto:peer@vitstudent.ac.in');
    expect(within(messages).getByText('Does your notebook have a blue cover?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const form = screen.getByRole('form', { name: 'Send reply' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'Yes, that sounds like mine.' } });
    fireEvent.submit(form);
    expect(await within(messages).findByText('Yes, that sounds like mine.')).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(api + '/lost-found/matches/match-1/contact',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"message":"Yes, that sounds like mine."') }));
  });

  it('shows a direct claim inside Review matches even without an automatic match', async () => {
    const found = { ...report, kind: 'FOUND', status: 'OPEN', pendingMatches: 0 };
    const claim = {
      id: 'claim-1', senderId: other.id, senderName: other.fullName, senderEmail: 'peer@vitstudent.ac.in',
      message: 'There is a blue sticker inside.', createdAt: '2026-12-11T08:00:00Z',
    };
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, opts) => {
      if (path === api + '/lost-found/lost-1/contact') return opts?.method === 'POST' ? json({ sent: true }, 201)
        : json({ conversations: [{ claimantId: other.id, name: other.fullName, messages: [claim] }] });
      if (path === api + '/lost-found/lost-1/matches') return json({ matches: [] });
      return json({ items: [found] });
    });
    renderUtilities();
    fireEvent.click(await screen.findByRole('button', { name: 'Review matches' }));
    const messages = await screen.findByRole('list', { name: 'Private claim messages' });
    expect(within(messages).getByText(other.fullName)).toBeInTheDocument();
    expect(within(messages).getByText(claim.message)).toBeInTheDocument();
    expect(within(messages).getByRole('link', { name: claim.senderEmail })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reply' }));
    const form = screen.getByRole('form', { name: 'Send reply' });
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'I can meet you in the library.' } });
    fireEvent.submit(form);
    expect(fetcher).toHaveBeenCalledWith(api + '/lost-found/lost-1/contact',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"claimantId":"peer"') }));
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
    expect(within(form).getByText(`Your name, VIT email, and message go privately to ${other.fullName} in Review matches.`)).toBeInTheDocument();
    fireEvent.change(within(form).getByRole('textbox', { name: 'Message' }), { target: { value: 'Found near TT block.' } });
    fireEvent.submit(form);

    expect(await screen.findByText('Message sent', { exact: true })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found/lost-2/contact',
      expect.objectContaining({ method: 'POST', body: expect.stringContaining('"message":"Found near TT block."') }));
  });

  it('copies the reporter’s phone without rendering it and provides a private claim action', async () => {
    const phone = '+12025550101';
    const found = { ...report, id: 'found-2', kind: 'FOUND', status: 'OPEN', reporter: other, hasContactPhone: true };
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) =>
      path === api + '/lost-found/found-2/phone' ? json({ phone }) : json({ items: [found] }));
    renderUtilities();
    const action = await screen.findByRole('button', { name: 'Copy phone number' });
    expect(fetcher).not.toHaveBeenCalledWith(api + '/lost-found/found-2/phone', expect.anything());
    fireEvent.click(action);
    expect(await screen.findByText('Phone number copied.')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith(phone);
    expect(document.body.textContent).not.toContain(phone);
    fireEvent.click(screen.getByRole('button', { name: 'This is my item' }));
    expect(screen.getByRole('form', { name: 'Send message' })).toBeInTheDocument();
  });

  it('opens match details from an alert link', async () => {
    const found = { ...report, id: 'found-1', title: 'Found notebook', reporter: other };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      if (path === '/api/v1/notifications') return json({ notifications: [{
        id: 'alert-1', module: 'UTILITIES', eventType: 'LOST_FOUND_MATCH', tier: 1, isRead: false,
        title: 'Possible match for Blue notebook', body: 'Please review the match.',
        payload: { matchId: 'match-1' },
      }] });
      if (path === api + '/lost-found?match=match-1') return json({ items: [report] });
      if (path === api + '/lost-found/lost-1/matches') return json({ matches: [{
        id: 'match-1', status: 'PENDING', score: 0.88, lostItem: report, foundItem: found,
      }] });
      return json({ connected: false });
    });

    signIn();
    render(<MemoryRouter initialEntries={['/dashboard/notifications']}>
      <Routes>
        <Route path="/dashboard/notifications" element={<PageLogProvider page="/dashboard/notifications"><NotificationsPage /></PageLogProvider>} />
        <Route path="/dashboard/utilities" element={<PageLogProvider page="/dashboard/utilities"><UtilitiesPage /></PageLogProvider>} />
      </Routes>
    </MemoryRouter>);
    fireEvent.click(await screen.findByRole('link', { name: 'Review match' }));
    expect(await screen.findByRole('heading', { name: 'Found notebook' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All reports' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found?match=match-1', expect.anything());
  });

  it('uploads a selected photo and uses the returned path when posting the report', async () => {
    const signedUrl = 'https://storage.example/upload';
    const imagePath = 'lost-found/student/test-image.jpg';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
      if (path === api + '/storage/signed-upload') return json({ signedUrl, path: imagePath });
      if (path === signedUrl) return json({});
      if (path === api + '/lost-found' && options?.method === 'POST') return json({ matches: [] }, 201);
      return json({ items: [] });
    });

    renderUtilities();
    Object.defineProperty(screen.getByRole('region', { name: 'Utilities tools' }), 'scrollIntoView', { value: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Report an item' }));
    const form = screen.getByRole('form', { name: 'Report an item' });
    fireEvent.change(within(form).getByLabelText('Title'), { target: { value: 'Blue notebook' } });
    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'Blue notebook with grid paper' } });
    fireEvent.change(within(form).getByLabelText('Category'), { target: { value: 'BOOKS' } });
    fireEvent.change(within(form).getByRole('textbox', { name: /Contact phone number/ }), { target: { value: '+1 (202) 555-0101' } });
    const photo = new File(['photo'], 'notebook.jpg', { type: 'image/jpeg' });
    fireEvent.change(within(form).getByLabelText(/Photo \(optional\)/), { target: { files: [photo] } });
    fireEvent.submit(form);

    expect(await screen.findByText('You haven’t posted here yet.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(signedUrl, expect.objectContaining({ method: 'PUT', body: photo }));
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found', expect.objectContaining({
      method: 'POST', body: expect.stringContaining(`"imagePath":"${imagePath}"`),
    }));
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"reporterPhone":"+12025550101"'),
    }));
  });

  it('lets the owner remove a resolved report after confirmation', async () => {
    let removed = false;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
      if (path === api + '/lost-found/lost-1' && options?.method === 'DELETE') {
        removed = true;
        return json({ removed });
      }
      return json({ items: removed ? [] : [{ ...report, status: 'RESOLVED' }] });
    });

    renderUtilities();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove report' }));
    expect(removed).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }));
    expect(await screen.findByText('No posts yet.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(api + '/lost-found/lost-1', expect.objectContaining({ method: 'DELETE' }));
  });

  it('omits the removed Marketplace tab even when ?view=marketplace is requested', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => json({ items: [] }));
    renderUtilities('?view=marketplace');
    expect(await screen.findByRole('button', { name: 'Lost & Found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Marketplace' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Lost & Found' })).toBeInTheDocument();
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
            sourceUrl: 'https://vit.ac.in/academics/library',
          }],
        });
      }
      return json({
        facilities: [
          {
            id: 'cafe-1', name: 'DC Bakery', category: 'CAFE',
            locationText: 'Foodys Lawn', openHours: '8:00 AM - 9:00 PM',
            isAvailable: true, building: null,
            sourceUrl: 'https://vit.ac.in/campus-life',
          },
          {
            id: 'lib-1', name: 'Periyar Central Library', category: 'LIBRARY',
            locationText: 'Central Lawn', openHours: '8:00 AM - 12:00 AM',
            isAvailable: true, building: { id: 'b1', code: 'LIB', name: 'Central Library' },
            sourceUrl: 'https://vit.ac.in/academics/library',
          },
        ],
      });
    });

    renderUtilities('?view=directory');
    expect(await screen.findByRole('heading', { name: 'DC Bakery' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Periyar Central Library' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('link', { name: /vit source/i })).toBeNull();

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
