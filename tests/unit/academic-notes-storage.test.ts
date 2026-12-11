import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noteFileUrl, redirectToStoredNote, removeStoredNote, verifyNoteUpload } from '../../src/modules/academics/notes-storage.js';

const storage = vi.hoisted(() => ({ info: vi.fn(), createSignedUrl: vi.fn(), remove: vi.fn() }));
vi.mock('../../src/lib/supabase.js', () => ({
  getSupabaseAdmin: () => ({ storage: { from: () => storage } }),
}));

const path = 'notes/student-1/1-study.pdf';

describe('Shared academic note storage', () => {
  beforeEach(() => vi.resetAllMocks());

  it('verifies owned PDF, PPTX, and Word notes and cleans up removed files', async () => {
    storage.info.mockResolvedValue({ data: { contentType: 'application/pdf', size: 512 } });
    storage.createSignedUrl.mockResolvedValue({ data: { signedUrl: 'https://example.test/download' } });
    storage.remove.mockResolvedValue({ data: [], error: null });

    const fileUrl = await verifyNoteUpload('student-1', path);
    expect(noteFileUrl({ id: 'note-1', fileUrl })).toBe('/api/v1/academics/notes/note-1/file');
    await expect(redirectToStoredNote(fileUrl)).resolves.toBe('https://example.test/download');
    expect(storage.createSignedUrl).toHaveBeenCalledWith(path, 120, { download: true });
    expect(noteFileUrl({ id: 'note-2', fileUrl: 'https://example.test/notes' })).toBe('https://example.test/notes');

    const pptxPath = 'notes/student-1/slides.pptx';
    storage.info.mockResolvedValueOnce({
      data: { contentType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', size: 2048 },
    });
    await expect(verifyNoteUpload('student-1', pptxPath)).resolves.toBe(`storage:${pptxPath}`);

    const docxPath = 'notes/student-1/summary.docx';
    storage.info.mockResolvedValueOnce({
      data: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 1024 },
    });
    await expect(verifyNoteUpload('student-1', docxPath)).resolves.toBe(`storage:${docxPath}`);

    await removeStoredNote(fileUrl);
    expect(storage.remove).toHaveBeenCalledWith([path]);
  });

  it('rejects another student’s path, unsupported formats, mismatched HTML metadata, and oversized files', async () => {
    await expect(verifyNoteUpload('student-2', path)).rejects.toMatchObject({ statusCode: 400 });
    expect(storage.info).not.toHaveBeenCalled();

    await expect(verifyNoteUpload('student-1', 'notes/student-1/script.exe')).rejects.toMatchObject({ statusCode: 400 });

    storage.info.mockResolvedValue({ data: { contentType: 'text/html', size: 100 } });
    await expect(verifyNoteUpload('student-1', path)).rejects.toMatchObject({ statusCode: 400 });
    storage.info.mockResolvedValue({ data: { contentType: 'application/pdf', size: 9 * 1024 * 1024 } });
    await expect(verifyNoteUpload('student-1', path)).rejects.toMatchObject({ statusCode: 400 });
  });
});
