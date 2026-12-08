import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';

const STORED_NOTE_PREFIX = 'storage:notes/';
const MAX_PDF_BYTES = 8 * 1024 * 1024;

function notesStorage() {
  return getSupabaseAdmin().storage.from(env.SUPABASE_STORAGE_BUCKET);
}

export function isStoredNote(fileUrl: string) {
  return fileUrl.startsWith(STORED_NOTE_PREFIX);
}

export function noteFileUrl(note: { id: string; fileUrl: string }) {
  return isStoredNote(note.fileUrl) ? `/api/v1/academics/notes/${note.id}/file` : note.fileUrl;
}

export async function verifyNoteUpload(userId: string, path: string) {
  const prefix = `notes/${userId}/`;
  const name = path.slice(prefix.length);
  if (!path.startsWith(prefix) || !/^[a-zA-Z0-9._-]+\.pdf$/i.test(name) || name.includes('..')) {
    throw Errors.badRequest('Choose a PDF uploaded by your account.');
  }
  const { data, error } = await notesStorage().info(path);
  if (error || !data) throw Errors.serviceUnavailable('Could not verify the uploaded PDF.');
  if (data.contentType?.toLowerCase() !== 'application/pdf' || !data.size || data.size > MAX_PDF_BYTES) {
    throw Errors.badRequest('Shared PDFs must be between 1 byte and 8 MB.');
  }
  return 'storage:' + path;
}

export async function redirectToStoredNote(storedFileUrl: string) {
  const path = storedFileUrl.slice('storage:'.length);
  const { data, error } = await notesStorage().createSignedUrl(path, 120, { download: true });
  if (error || !data) throw Errors.serviceUnavailable('Could not open the shared PDF.');
  return data.signedUrl;
}
