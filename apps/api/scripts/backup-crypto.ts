import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';

const KEY_FILE = resolve(homedir(), '.prevue-backup-key');
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function readBackupKey(): Buffer {
  const configured = process.env.PREVUE_BACKUP_KEY?.trim();
  if (configured) {
    return normalizeKey(configured);
  }
  if (!existsSync(KEY_FILE)) {
    mkdirSync(dirname(KEY_FILE), { recursive: true });
    writeFileSync(KEY_FILE, `${randomBytes(32).toString('hex')}\n`, { mode: 0o600 });
  }
  return normalizeKey(readFileSync(KEY_FILE, 'utf8').trim());
}

export function encryptBackupBytes(plain: Buffer, key = readBackupKey()): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
}

export function decryptBackupBytes(payload: Buffer, key = readBackupKey()): Buffer {
  if (payload.length < IV_BYTES + TAG_BYTES) {
    throw new Error('The backup file is too short to decrypt.');
  }
  const iv = payload.subarray(0, IV_BYTES);
  const tag = payload.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
  const encrypted = payload.subarray(IV_BYTES + TAG_BYTES);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

function normalizeKey(value: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(value)) {
    return Buffer.from(value, 'hex');
  }
  return scryptSync(value, 'prevue-backup', 32);
}
