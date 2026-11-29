import crypto from 'crypto';

const CURRENT_KEY_VERSION = 'v1';
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * Validates cryptographic configuration at application startup.
 * Throws in production if DATABASE_ENCRYPTION_KEY is not configured or too weak.
 */
export function validateCryptoConfig() {
  const key = process.env.DATABASE_ENCRYPTION_KEY;
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'FATAL: DATABASE_ENCRYPTION_KEY environment variable is required in production mode. ' +
        'Configure a 32+ character high-entropy key before launching.'
      );
    }
    console.warn(
      '[CRYPTO WARNING] DATABASE_ENCRYPTION_KEY not set. Using isolated development encryption key. ' +
      'Do NOT use this configuration for production data.'
    );
  } else if (key.length < 32) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('FATAL: DATABASE_ENCRYPTION_KEY must be at least 32 characters long for AES-256-GCM.');
    }
  }
}

/**
 * Derives a 256-bit encryption key using SHA-256.
 */
function getEncryptionKey(_version = CURRENT_KEY_VERSION) {
  const secret = process.env.DATABASE_ENCRYPTION_KEY;
  if (!secret) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATABASE_ENCRYPTION_KEY is required in production.');
    }
    return crypto.createHash('sha256').update('db-vision-dev-isolated-encryption-key-2026').digest();
  }
  return crypto.createHash('sha256').update(secret).digest();
}

/**
 * Encrypts a plaintext credential string using AES-256-GCM with authenticated tags and versioning.
 * Format: v1:<ivHex>:<tagHex>:<ciphertextHex>
 */
export function encryptCredential(text) {
  if (!text) return '';
  try {
    const iv = crypto.randomBytes(IV_LENGTH);
    const key = getEncryptionKey(CURRENT_KEY_VERSION);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

    let encrypted = cipher.update(text, 'utf8', 'hex');
    encrypted += cipher.final('hex');
    const tag = cipher.getAuthTag();

    return `${CURRENT_KEY_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted}`;
  } catch (err) {
    throw new Error(`Credential encryption failed: ${err.message || 'Cipher initialization error'}`);
  }
}

/**
 * Decrypts an encrypted credential string.
 */
export function decryptCredential(encryptedData) {
  if (!encryptedData) return '';

  if (!encryptedData.includes(':')) {
    return encryptedData;
  }

  const parts = encryptedData.split(':');

  try {
    let version = CURRENT_KEY_VERSION;
    let ivHex;
    let tagHex;
    let encryptedText;

    if (parts.length === 4 && parts[0].startsWith('v')) {
      [version, ivHex, tagHex, encryptedText] = parts;
    } else if (parts.length === 3) {
      [ivHex, tagHex, encryptedText] = parts;
      version = 'v0-legacy';
    } else {
      return '';
    }

    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');

    if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
      return '';
    }

    const key = getEncryptionKey(version);
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);

    let decrypted = decipher.update(encryptedText, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  } catch {
    return '';
  }
}

/**
 * Migrates a credential from legacy format or plaintext to the latest versioned AES-256-GCM format.
 */
export function migrateCredential(credential) {
  if (!credential) return { migrated: false, value: '' };
  if (credential.startsWith(`${CURRENT_KEY_VERSION}:`)) {
    return { migrated: false, value: credential };
  }

  const decrypted = decryptCredential(credential);
  if (!decrypted) {
    return { migrated: false, value: credential };
  }

  const reencrypted = encryptCredential(decrypted);
  return { migrated: true, value: reencrypted };
}
