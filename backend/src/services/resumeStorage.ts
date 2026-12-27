import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

// Private storage root. It is deliberately NOT mounted by express.static and must not live under a web root.
export const storageRoot = () => path.resolve(process.env.PRIVATE_STORAGE_DIR || './storage');

function resolveKey(key: string): string {
  const full = path.resolve(storageRoot(), key);
  // Defence in depth against path traversal via a tampered DB value.
  if (!full.startsWith(storageRoot() + path.sep)) throw new Error('Invalid storage key');
  return full;
}

export async function saveResumeFile(userId: string, buf: Buffer, ext: string) {
  const key = path.posix.join('resumes', userId, `${crypto.randomUUID()}${ext}`);
  const full = resolveKey(key);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, buf, { mode: 0o600 });
  return { key, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

export const readStoredFile = (key: string) => fs.readFile(resolveKey(key));
export const deleteStoredFile = (key: string) => fs.rm(resolveKey(key), { force: true });
export const storedFilePath = (key: string) => resolveKey(key);
