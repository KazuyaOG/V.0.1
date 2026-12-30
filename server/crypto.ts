import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { SECRET_KEY_FILE, ensureStudioDirs } from './paths.js';

let cachedKey: Buffer | null = null;

async function getEncryptionKey(): Promise<Buffer> {
  if (cachedKey) return cachedKey;

  const envKey = process.env.STUDIO_SECRET_KEY?.trim();
  if (envKey) {
    cachedKey = crypto.createHash('sha256').update(envKey).digest();
    return cachedKey;
  }

  await ensureStudioDirs();
  try {
    const existingHex = (await fs.readFile(SECRET_KEY_FILE, 'utf-8')).trim();
    if (existingHex.length === 64) {
      cachedKey = Buffer.from(existingHex, 'hex');
      return cachedKey;
    }
  } catch {
    // Generate a new machine-local key file
  }

  const key = crypto.randomBytes(32);
  await fs.writeFile(SECRET_KEY_FILE, key.toString('hex'), { mode: 0o600 });
  cachedKey = key;
  return key;
}

export interface EncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
  maskedHint: string;
  updatedAt: string;
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return '••••';
  return `••••${trimmed.slice(-4)}`;
}

export async function encryptSecret(plaintext: string): Promise<EncryptedBlob> {
  const key = await getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: enc.toString('base64'),
    maskedHint: maskSecret(plaintext),
    updatedAt: new Date().toISOString(),
  };
}

export async function decryptSecret(blob: EncryptedBlob | undefined): Promise<string | null> {
  if (!blob) return null;
  try {
    const key = await getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(blob.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(blob.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return null;
  }
}
