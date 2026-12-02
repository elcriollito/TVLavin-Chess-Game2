import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export function lichessCryptoReady(env = process.env) {
    try { encryptionKey(env); return true; } catch { return false; }
}

export function encryptLichessSecret(value, binding, env = process.env) {
    if (!value || !binding) throw new Error('LICHESS_ENCRYPTION_INPUT_INVALID');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(env), iv);
    cipher.setAAD(Buffer.from(String(binding), 'utf8'));
    const ciphertext = Buffer.concat([cipher.update(String(value), 'utf8'), cipher.final()]);
    return {
        ciphertext: ciphertext.toString('base64'),
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64')
    };
}

export function decryptLichessSecret(record, binding, env = process.env) {
    try {
        const decipher = createDecipheriv('aes-256-gcm', encryptionKey(env), strictBase64(record.iv));
        decipher.setAAD(Buffer.from(String(binding), 'utf8'));
        decipher.setAuthTag(strictBase64(record.tag));
        return Buffer.concat([
            decipher.update(strictBase64(record.ciphertext)), decipher.final()
        ]).toString('utf8');
    } catch { throw new Error('LICHESS_SECRET_DECRYPTION_FAILED'); }
}

export function hashLichessState(state) {
    return createHash('sha256').update(String(state), 'utf8').digest('hex');
}

export function createPkceMaterial() {
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(64).toString('base64url');
    const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
    return { state, verifier, challenge };
}

function encryptionKey(env) {
    const value = String(env.CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY || '');
    const key = strictBase64(value);
    if (key.length !== 32 || key.toString('base64') !== value) throw new Error('LICHESS_ENCRYPTION_UNAVAILABLE');
    return key;
}

function strictBase64(value) {
    if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(value)) {
        throw new Error('INVALID_BASE64');
    }
    const decoded = Buffer.from(value, 'base64');
    if (decoded.toString('base64') !== value) throw new Error('INVALID_BASE64');
    return decoded;
}
