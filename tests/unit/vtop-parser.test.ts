import { describe, expect, it } from 'vitest';
import { parseTimeToMinutes, parseVtopHtml } from '../../src/modules/integration/vtop-parser.js';
import { buildPrivacyScopedAutofill } from '../../src/modules/integration/integration.service.js';

describe('VTOP Parser & Privacy-Scoped Autofill', () => {
  it('parses exported VTOP HTML tables into normalized courses and timetable slots', () => {
    const sampleHtml = `
      <div>
        <span data-vtop-regno>23BCE1042</span>
        <span data-vtop-name>Aarav Sharma</span>
        <table>
          <tr><th>Code</th><th>Course</th><th>Slot</th><th>Room</th><th>Faculty</th></tr>
          <tr>
            <td>BCSE302L</td>
            <td>Database Systems</td>
            <td>A1+TA1</td>
            <td>PRP-214</td>
            <td>Dr. Kavitha Nair</td>
          </tr>
        </table>
      </div>
    `;

    const parsed = parseVtopHtml(sampleHtml);
    expect(parsed.regNo).toBe('23BCE1042');
    expect(parsed.fullName).toBe('Aarav Sharma');
    expect(parsed.slots.length).toBe(2);
    expect(parsed.slots[0]?.courseCode).toBe('BCSE302L');
    expect(parsed.slots[0]?.roomCode).toBe('PRP-214');
    expect(parsed.slots[0]?.facultyName).toBe('Dr. Kavitha Nair');
  });

  it('extracts hostel room number from VTOP profile attributes', () => {
    const parsed = parseVtopHtml(
      '<span data-vtop-hostel>Block A</span><span data-vtop-room-number>312</span>'
    );

    expect(parsed.hostelBlock).toBe('Block A');
    expect(parsed.roomNumber).toBe('312');
  });

  it('parses HH:MM into minutes and rejects malformed times', () => {
    expect(parseTimeToMinutes('08:50')).toBe(530);
    expect(() => parseTimeToMinutes('25:99')).toThrow();
    expect(() => parseTimeToMinutes('bad')).toThrow();
  });

  it('builds form autofill strictly from owning student profile', () => {
    const mockUser = {
      id: 'u1',
      supabaseUserId: 'sub1',
      regNo: '23BCE1042',
      vitEmail: 'aarav@vitstudent.ac.in',
      fullName: 'Aarav Sharma',
      phone: '+91-9999999999',
      role: 'STUDENT' as const,
      branch: 'CSE',
      semester: 5,
      hostelBlock: 'MH-Q',
      roomNumber: '412',
      vtopSyncedAt: new Date(),
      vtopUsername: null,
      vtopPasswordEncrypted: null,
      vtopCookiesEncrypted: null,
      vtopPortal: 'VTOP',
      monthlyCreditsTotal: 0,
      monthlyCreditsRemaining: 0,
      monthlyCreditsMonth: null,
      autofillData: { proctorName: 'Dr. Kavitha Nair' },
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const filled = buildPrivacyScopedAutofill(
      mockUser,
      ['regNo', 'fullName', 'hostelBlock', 'proctorName'],
      { reason: 'Weekend Home Visit' }
    );

    expect(filled).toEqual({
      regNo: '23BCE1042',
      fullName: 'Aarav Sharma',
      hostelBlock: 'MH-Q',
      proctorName: 'Dr. Kavitha Nair',
      reason: 'Weekend Home Visit',
    });
  });
});
