import { AppError } from './errors';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export const randomToken = (bytes = 32): string => toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));

export async function sha256(text: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))));
}

/** Compares two secrets without revealing, through timing, how much of them matched. */
export async function secretsMatch(a: string, b: string): Promise<boolean> {
  const key = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) as CryptoKey;
  const [left, right] = await Promise.all([
    crypto.subtle.sign('HMAC', key, encoder.encode(a)),
    crypto.subtle.sign('HMAC', key, encoder.encode(b)),
  ]);
  const x = new Uint8Array(left);
  const y = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i]! ^ y[i]!;
  return difference === 0;
}

let cached: { secret: string; key: Promise<CryptoKey> } | null = null;

function encryptionKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new AppError('not_configured', 'The ENCRYPTION_KEY secret is not set on the server.');
  if (cached?.secret === secret) return cached.key;
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = fromBase64(secret);
  } catch {
    throw new AppError('not_configured', 'The ENCRYPTION_KEY secret is not valid base64.');
  }
  if (raw.length !== 32) throw new AppError('not_configured', 'The ENCRYPTION_KEY secret must be 32 bytes, base64-encoded.');
  cached = { secret, key: crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  return cached.key;
}

/**
 * AES-256-GCM. `context` is authenticated but not stored, so a value encrypted
 * for one user or purpose cannot be decrypted as another.
 */
export async function seal(secret: string | undefined, context: string, plaintext: string): Promise<string> {
  const key = await encryptionKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(context) }, key, encoder.encode(plaintext),
  );
  const out = new Uint8Array(12 + body.byteLength);
  out.set(iv);
  out.set(new Uint8Array(body), 12);
  return toBase64Url(out);
}

/** Returns null when the value was tampered with, or sealed under another key or context. */
export async function unseal(secret: string | undefined, context: string, sealed: string): Promise<string | null> {
  const key = await encryptionKey(secret);
  try {
    const bytes = fromBase64(sealed);
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: encoder.encode(context) }, key, bytes.slice(12),
    );
    return decoder.decode(plain);
  } catch {
    return null;
  }
}
