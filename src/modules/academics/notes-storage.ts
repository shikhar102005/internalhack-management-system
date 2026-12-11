import { env } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';
import { getSupabaseAdmin } from '../../lib/supabase.js';

const STORED_NOTE_PREFIX = 'storage:notes/';
const MAX_NOTE_BYTES = 8 * 1024 * 1024;
const NOTE_FILE_PATTERN = /^[a-zA-Z0-9._-]+\.(pdf|pptx?|docx?|xlsx?|txt|md|csv)$/i;
const ALLOWED_NOTE_MIME_BY_EXT: Record<string, readonly string[]> = {
  pdf: ['application/pdf'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  txt: ['text/plain'],
  md: ['text/markdown', 'text/plain'],
  csv: ['text/csv', 'application/csv', 'text/plain'],
};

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
  const extMatch = name.match(NOTE_FILE_PATTERN);
  if (!path.startsWith(prefix) || !extMatch || name.includes('..')) {
    throw Errors.badRequest('Choose a supported notes file (PDF, PPT, PPTX, DOC, DOCX, XLS, XLSX, TXT, MD, CSV) uploaded by your account.');
  }
  const ext = extMatch[1]!.toLowerCase();
  const allowedMimes = ALLOWED_NOTE_MIME_BY_EXT[ext] ?? [];
  const { data, error } = await notesStorage().info(path);
  if (error || !data) throw Errors.serviceUnavailable('Could not verify the uploaded notes file.');
  const contentType = data.contentType?.toLowerCase().split(';')[0]?.trim() ?? '';
  const validMime = !contentType || contentType === 'application/octet-stream' || allowedMimes.includes(contentType);
  if (!validMime || !data.size || data.size > MAX_NOTE_BYTES) {
    throw Errors.badRequest('Shared note files must match an allowed document type and be at most 8 MB.');
  }
  return 'storage:' + path;
}

export async function redirectToStoredNote(storedFileUrl: string) {
  const path = storedFileUrl.slice('storage:'.length);
  const { data, error } = await notesStorage().createSignedUrl(path, 120, { download: true });
  if (error || !data) throw Errors.serviceUnavailable('Could not open the shared note file.');
  return data.signedUrl;
}

export async function removeStoredNote(storedFileUrl: string) {
  if (!isStoredNote(storedFileUrl)) return;
  const path = storedFileUrl.slice('storage:'.length);
  await notesStorage().remove([path]).catch(() => undefined);
}
