/**
 * Shared Supabase client for Vercel serverless functions.
 * Elevated server credentials only. Class checks do not authenticate a token.
 */

import { createClient } from '@supabase/supabase-js';

let cached;

export function serverConfigured(env = process.env) {
    try {
        const url = getSupabaseUrl(env);
        return Boolean(url && getSupabaseServerKey(env));
    } catch {
        return false;
    }
}

export function optionalServerClient() {
    return serverConfigured() ? getSupabase() : null;
}

export function getSupabase() {
    const url = getSupabaseUrl(process.env);
    const key = getSupabaseServerKey(process.env);
    if (!url || !key) throw new Error('Missing Supabase server configuration');
    if (cached?.key !== key || cached?.url !== url) {
        const client = createClient(url, key, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
        cached = { client, key, url };
    }
    return cached.client;
}

export function getSupabaseUrl(env = process.env) {
    const normalize = value => String(value || '').trim().replace(/\/+$/, '');
    const privateUrl = normalize(env.SUPABASE_URL);
    const publicUrl = normalize(env.NEXT_PUBLIC_SUPABASE_URL);
    if (privateUrl && publicUrl && privateUrl !== publicUrl) return '';
    const value = privateUrl || publicUrl;
    try {
        const { origin, protocol, hostname } = new URL(value);
        const local = !env.VERCEL && !env.VERCEL_ENV && ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
        if (origin !== value || (protocol !== 'https:' && !(protocol === 'http:' && local))) return '';
        if (env.VERCEL_ENV && env.VERCEL_ENV !== 'production' && hostname === 'jczauvkfkweuvdpurpem.supabase.co') return '';
        return origin;
    } catch {
        return '';
    }
}

export function getSupabaseServerKey(env = process.env) {
    const mode = env.CAISSA_SUPABASE_KEY_MODE ?? 'compatible';
    if (mode !== 'compatible' && mode !== 'modern') throw new Error('SUPABASE_KEY_MODE_INVALID');
    const modern = env.SUPABASE_SECRET_KEY;
    if (modern !== undefined || mode === 'modern') {
        if (typeof modern !== 'string' || !/^sb_secret_[A-Za-z0-9_-]+$/u.test(modern)) {
            throw new Error('SUPABASE_SECRET_KEY_INVALID_CLASS');
        }
        return modern;
    }

    const legacy = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!legacy) return '';
    if (legacy !== env.SUPABASE_SERVICE_ROLE_KEY || legacyJwtRole(legacy) !== 'service_role') {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY_INVALID_CLASS');
    }
    return legacy;
}

export function getSupabasePublishableKey(env = process.env) {
    const key = String(
        env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
        || env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''
    ).trim();
    if (!key) return '';
    if (key.startsWith('sb_publishable_') || legacyJwtRole(key) === 'anon') return key;
    return '';
}

function legacyJwtRole(value) {
    try {
        const parts = String(value).split('.');
        if (parts.length !== 3 || parts.some(part => !/^[A-Za-z0-9_-]+$/u.test(part))) return '';
        const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
        if (header?.alg !== 'HS256') return '';
        const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        return typeof payload?.role === 'string' ? payload.role : '';
    } catch (_) {
        return '';
    }
}
