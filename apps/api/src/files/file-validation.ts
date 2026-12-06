import { createHash } from 'node:crypto';
export const HARD_MAX = 10 * 1024 * 1024;
export const MEDIA_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'] as const;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function maxBytes(value = process.env.FILE_MAX_BYTES): number {
  if (value === undefined) return HARD_MAX;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > HARD_MAX) throw new Error('Invalid FILE_MAX_BYTES');
  return n;
}
export function safeName(raw: string): string {
  if (typeof raw !== 'string') throw new Error('Filename required');
  const name = raw.normalize('NFC');
  if (!name || name !== name.trim() || name.length > 200 || /[\\/\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069<>:"|?*]/u.test(name) || /[\ud800-\udfff]/u.test(name) || name === '.' || name === '..' || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw new Error('Unsafe filename');
  return name;
}
export function validateFile(name: string, bytes: Buffer, claimed: string, limit: number) {
  name = safeName(name);
  if (!Buffer.isBuffer(bytes) || bytes.length < 1 || bytes.length > limit) throw new Error('File exceeds allowed size or is empty');
  const ext = name.split('.').pop()?.toLowerCase();
  let mediaType: typeof MEDIA_TYPES[number];
  if (ext === 'pdf' && bytes.subarray(0, 5).toString() === '%PDF-' && /%%EOF\s*$/.test(bytes.subarray(-1024).toString('latin1'))) mediaType = 'application/pdf';
  else if (ext === 'png' && bytes.length >= 33 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) && bytes.subarray(12,16).toString() === 'IHDR' && bytes.subarray(-12,-8).readUInt32BE() === 0 && bytes.subarray(-8,-4).toString() === 'IEND') mediaType = 'image/png';
  else if ((ext === 'jpg' || ext === 'jpeg') && bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 && bytes[bytes.length-2] === 255 && bytes[bytes.length-1] === 217) mediaType = 'image/jpeg';
  else if (ext === 'txt') {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u.test(text)) throw new Error('Invalid text file');
    mediaType = 'text/plain';
  } else throw new Error('Unsupported file type or invalid signature');
  if (claimed && claimed !== 'application/octet-stream' && claimed !== mediaType) throw new Error('File content does not match its declared type');
  return { name, mediaType, size: bytes.length, sha256: digest(bytes) };
}
export function digest(bytes: Buffer): string { return createHash('sha256').update(bytes).digest('hex'); }
export function storageKey(tenantId: string, id: string): string {
  if (!UUID.test(tenantId) || !UUID.test(id)) throw new Error('Invalid storage identity');
  return `tenants/${tenantId}/files/${id}`;
}
