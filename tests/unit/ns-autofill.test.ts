import { describe, expect, it, vi } from 'vitest';
import {
  parseNsNoticeText,
  nsPortalSubmissionProblem,
  fillNsFormWithPlaywright,
  setNsAutofillAdapterForTest,
} from '../../src/modules/integration/ns-autofill.service.js';

const mockUpsert = vi.fn().mockResolvedValue({ id: 'tpl-ns-1', code: 'NS_LATE_HOUR' });
const mockCreateSubmission = vi.fn().mockResolvedValue({ id: 'sub-1' });
const mockUpdateSubmission = vi.fn().mockResolvedValue({ id: 'sub-1' });
const mockFindSubmission = vi.fn().mockResolvedValue(null);
const mockDispatchNotification = vi.fn().mockResolvedValue({ id: 'notif-1' });

vi.mock('../../src/lib/prisma.js', () => ({
  getPrisma: () => ({
    formTemplate: { upsert: mockUpsert },
    formAutofillSubmission: { create: mockCreateSubmission, update: mockUpdateSubmission, findFirst: mockFindSubmission },
  }),
}));

vi.mock('../../src/modules/notifications/notification.service.js', () => ({
  dispatchNotification: (...args: unknown[]) => mockDispatchNotification(...args),
}));

describe('NS Autofill Image Parser & Playwright Flow', () => {
  it('recognizes a VTOP rejection in the submit response body and leaves an empty reply alone', () => {
    expect(nsPortalSubmissionProblem('<h4>Already an approved request exists. One request at a time.</h4>')).toEqual({
      sessionExpired: false, message: 'Already an approved request exists. One request at a time.',
    });
    expect(nsPortalSubmissionProblem('<form id="vtopLoginForm"></form>')).toEqual({ sessionExpired: true });
    expect(nsPortalSubmissionProblem('')).toBeUndefined();
  });
  it('accurately extracts faculty, venue, club work, dates, and 24h times from notice text', () => {
    const sampleNotice = `
      School: SCOPE
      Venue: TT 207
      Faculty Coordinator: 12392. Boominathan P
      Work: Clubs/Chapters Work
      Brief: Work Related to Riviera
      From: 08/12/2026
      To: 11/12/2026
      TIME: 9PM-1AM
    `;
    const parsed = parseNsNoticeText(sampleNotice);
    expect(parsed.school).toBe('SCOPE');
    expect(parsed.faculty).toBe('12392. Boominathan P');
    expect(parsed.venue).toBe('TT 207');
    expect(parsed.venueType).toBe('ACADEMIC');
    expect(parsed.academicBlock).toBe('Technology Tower');
    expect(parsed.workRelatedTo).toBe('Clubs/Chapters Work');
    expect(parsed.workCategory).toBe('Clubs and Chapters');
    expect(parsed.briefDetail).toBe('Work Related to Riviera');
    expect(parsed.fromDate).toBe('2026-12-08');
    expect(parsed.toDate).toBe('2026-12-11');
    expect(parsed.fromTime).toBe('21:00');
    expect(parsed.toTime).toBe('01:00');
    expect(parsed.confidence).toBe('HIGH');
  });

  it('reads stacked screenshot labels and leaves missing dates and times blank', () => {
    expect(parseNsNoticeText('Faculty / Coordinator\nDr. Kavitha Nair\nVenue / Room\nSJT-404\nEvent: IEEE CS Hackathon')).toMatchObject({
      faculty: 'Dr. Kavitha Nair', venue: 'SJT-404', workRelatedTo: 'IEEE CS Hackathon',
      fromDate: '', toDate: '', fromTime: '', toTime: '',
    });
  });

  it('extracts VTOP venue types, block names, and work categories from a notice', () => {
    expect(parseNsNoticeText('Venue Type: MH-Music Room\nAcademic Block: Pearl Research Park Annexe\nWork: Cultural Events'))
      .toMatchObject({ venueType: 'MH_MUSIC_ROOM', academicBlock: 'Pearl Research Park Annexe', workCategory: 'Cultural Events' });
    expect(parseNsNoticeText('Venue: SJTA-405\nWork: Workshop and Conferences'))
      .toMatchObject({ academicBlock: 'SJT - Annexe', workCategory: 'Workshop and Conferences' });
  });

  it('fills form via Playwright adapter and dispatches success notification', async () => {
    setNsAutofillAdapterForTest({
      executeBrowserFill: async ({ fields }) => ({
        sent: true,
        filledFields: ['faculty', 'venueType', 'workRelatedTo', 'fromDate', 'toDate', 'fromTime', 'toTime'],
        message: `Filled ${fields.workRelatedTo} cleanly.`,
      }),
    });

    const user = {
      id: 'user-1',
      regNo: '23BCE1042',
      fullName: 'Shikhar Pandey',
      vtopCookiesEncrypted: null,
    } as never;

    const res = await fillNsFormWithPlaywright(user, {
      faculty: 'Dr. Kavitha Nair',
      venueType: 'ACADEMIC',
      venue: 'SJT-404',
      workRelatedTo: 'IEEE CS Hackathon',
      briefDetail: 'Late hour lab prep',
      fromDate: '2026-12-12',
      toDate: '2026-12-12',
      fromTime: '20:30',
      toTime: '23:30',
      submit: true,
    });

    expect(res.ok).toBe(true);
    expect(res.status).toBe('SENT');
    expect(res.filledFields.length).toBe(7);
    expect(mockDispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        title: 'NS Application Sent to VTOP',
      })
    );

    setNsAutofillAdapterForTest(null);
  });

  it('records FAILED status and dispatches failure notification when session expires', async () => {
    setNsAutofillAdapterForTest({
      executeBrowserFill: async () => {
        throw new Error('VTOP session expired or login required.');
      },
    });

    const user = {
      id: 'user-1',
      regNo: '23BCE1042',
      fullName: 'Shikhar Pandey',
      vtopCookiesEncrypted: null,
    } as never;

    const res = await fillNsFormWithPlaywright(user, {
      faculty: 'Dr. Kavitha Nair',
      venueType: 'ACADEMIC',
      workRelatedTo: 'IEEE CS Hackathon',
      briefDetail: 'Late hour lab prep',
      fromDate: '2026-12-12',
      toDate: '2026-12-12',
      fromTime: '20:30',
      toTime: '23:30',
      submit: true,
    });

    expect(res.ok).toBe(false);
    expect(res.status).toBe('FAILED');
    expect(res.sessionExpired).toBe(true);
    expect(res.message).toContain('VTOP session expired');
    expect(mockDispatchNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        title: 'NS Application Failed',
      })
    );

    setNsAutofillAdapterForTest(null);
  });

  it('records a submission timeout and returns it without sending again for the same request', async () => {
    const executeBrowserFill = vi.fn().mockResolvedValue({
      sent: false, unconfirmed: true, filledFields: ['faculty', 'venue'], message: 'The connection to VTOP timed out during submission.',
    });
    setNsAutofillAdapterForTest({ executeBrowserFill });
    try {
      const user = { id: 'user-1', vtopCookiesEncrypted: null } as never;
      const input = {
        requestId: '8c37ebfb-b50b-430b-a3d4-c8d2ab41d6d5', faculty: 'Dr. Kavitha Nair', venueType: 'ACADEMIC' as const,
        venue: 'SJT-404', workRelatedTo: 'Clubs/Chapters Work', briefDetail: 'Test notice',
        fromDate: '2026-12-12', toDate: '2026-12-12', fromTime: '20:30', toTime: '23:30', submit: true,
      };
      const result = await fillNsFormWithPlaywright(user, input);
      expect(result).toMatchObject({ ok: false, status: 'UNCONFIRMED' });
      expect(mockUpdateSubmission).toHaveBeenLastCalledWith(expect.objectContaining({
        data: expect.objectContaining({ status: 'UNCONFIRMED' }),
      }));
      mockFindSubmission.mockResolvedValueOnce({ id: result.submissionId, filledData: { result } });
      expect(await fillNsFormWithPlaywright(user, input)).toEqual(result);
      expect(executeBrowserFill).toHaveBeenCalledTimes(1);
    } finally {
      setNsAutofillAdapterForTest(null);
    }
  });

  it('keeps browser diagnostics private and handles concurrent independent autofill calls', async () => {
    setNsAutofillAdapterForTest({
      executeBrowserFill: async ({ fields }) => {
        if (fields.faculty === 'FAIL_ANSI') {
          throw new Error('\u001b[2mnavigating to "https://vtop.vit.ac.in/vtop/content"\u001b[22m');
        }
        return {
          sent: true,
          filledFields: ['faculty', 'venueType', 'briefDetail'],
          message: 'Playwright filled 3 field(s) cleanly.',
        };
      },
    });

    const user = {
      id: 'user-stress',
      regNo: '23BCE1042',
      fullName: 'Shikhar Pandey',
      vtopCookiesEncrypted: null,
    } as never;

    const ansiRes = await fillNsFormWithPlaywright(user, {
      faculty: 'FAIL_ANSI',
      venueType: 'ACADEMIC',
      workRelatedTo: 'Clubs/Chapters Work',
      briefDetail: 'Stress test',
      fromDate: '2026-12-12',
      toDate: '2026-12-12',
      fromTime: '20:30',
      toTime: '23:30',
      submit: true,
    });
    expect(ansiRes.ok).toBe(false);
    expect(ansiRes.message).not.toContain('\u001b');
    expect(ansiRes.message).toContain('VTOP autofill could not finish');
    expect(ansiRes.message).not.toContain('navigating to');

    const batch = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        fillNsFormWithPlaywright(user, {
          faculty: `Faculty ${i}`,
          venueType: 'ACADEMIC',
          workRelatedTo: 'Clubs/Chapters Work',
          briefDetail: `Stress run ${i}`,
          fromDate: '2026-12-12',
          toDate: '2026-12-12',
          fromTime: '20:30',
          toTime: '23:30',
          submit: true,
        })
      )
    );
    expect(batch.every((r) => r.ok && r.status === 'SENT')).toBe(true);

    setNsAutofillAdapterForTest(null);
  });
});
