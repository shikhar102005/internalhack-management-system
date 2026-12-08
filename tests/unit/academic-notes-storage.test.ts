import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noteFileUrl, redirectToStoredNote, verifyNoteUpload } from '../../src/modules/academics/notes-storage.js';

const storage = vi.hoisted(() => ({ info: vi.fn(), createSignedUrl: vi.fn() }));
vi.mock('../../src/lib/supabase.js', () => ({
  getSupabaseAdmin: () => ({ storage: { from: () => storage } }),
}));

const path = 'notes/student-1/1-study.pdf';

describe('Shared academic PDFs', () => {
  beforeEach(() => vi.resetAllMocks());

  it('verifies an owned PDF and serves it through a stable route with a short-lived download', async () => {
    storage.info.mockResolvedValue({ data: { contentType: 'application/pdf', size: 512 } });
    storage.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://example.test/download' } });

    const fileUrl = await verifyNoteUpload('student-1', path);
    expect(noteFileUrl({ id: 'note-1', fileUrl })).toBe('/api/v1/academics/notes/note-1/file');
    await expect(redirectToStoredNote(fileUrl)).resolves.toBe('https://example.test/download');
    expect(storage.createSignedUrl).toHaveBeenCalledWith(path, 120, { download: true });
    expect(noteFileUrl({ id: 'note-2', fileUrl: 'https://example.test/notes' })).toBe('https://example.test/notes');
  });

  it('rejects another student’s path before consulting storage and rejects non-PDF metadata', async () => {
    await expect(verifyNoteUpload('student-2', path)).rejects.toMatchObject({ statusCode: 400 });
    expect(storage.info).not.toHaveBeenCalled();

    storage.info.mockResolvedValue({ data: { contentType: 'text/html', size: 100 } });
    await expect(verifyNoteUpload('student-1', path)).rejects.toMatchObject({ statusCode: 400 });
    storage.info.mockResolvedValue({ data: { contentType: 'application/pdf', size: 9 * 1024 * 1024 } });
    await expect(verifyNoteUpload('student-1', path)).rejects.toMatchObject({ statusCode: 400 });
  });
});
