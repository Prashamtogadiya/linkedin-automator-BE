import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';

function getKey(): Buffer {
  const hex = process.env.ENCRYPTION_KEY;
  if (!hex || hex.length !== 64) {
    throw new Error('[Encryption] ENCRYPTION_KEY must be a 64-character hex string (32 bytes).');
  }
  return Buffer.from(hex, 'hex');
}

/**
 * Encrypts a string using AES-256-GCM.
 * Output format: base64(iv[16] + authTag[16] + ciphertext)
 */
export function encrypt(plaintext: string): string {
  if (typeof plaintext !== 'string') {
    throw new Error('[Encryption] encrypt() expected a string but received ' + typeof plaintext + '.');
  }
  const key = getKey();
  const iv = randomBytes(16);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64');
}

/**
 * Decrypts an AES-256-GCM encrypted string produced by `encrypt`.
 */
export function decrypt(ciphertext: string): string {
  const key = getKey();
  const buf = Buffer.from(ciphertext, 'base64');
  if (buf.length < 32) throw new Error('[Encryption] Ciphertext too short.');
  const iv = buf.subarray(0, 16);
  const authTag = buf.subarray(16, 32);
  const encrypted = buf.subarray(32);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return decipher.update(encrypted).toString('utf8') + decipher.final('utf8');
}

/**
 * Returns a SHA-256 hex hash of the given token.
 * Used for storing refresh tokens in the database without storing the raw value.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
