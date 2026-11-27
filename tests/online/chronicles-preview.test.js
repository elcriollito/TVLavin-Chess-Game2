import assert from 'node:assert/strict';
import test from 'node:test';
import { chroniclesPreviewOrigin } from '../../api/_lib/auth.js';
import { resolveChroniclesPreview } from '../../api/_lib/chronicles-preview.js';

test('Chronicles Preview requires the isolated Vercel origin, database and tournament scope', () => {
    const ref = 'imtwlzicxaaqjyvrkdsv';
    const event = '00000000-0000-4000-8000-000000000001';
    const env = {
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'caissa-arena-s001-beta-isolated-example-elcriollitos-projects.vercel.app',
        SUPABASE_URL: `https://${ref}.supabase.co`,
        CAISSA_CHRONICLES_PREVIEW: '1',
        CAISSA_CHRONICLES_TOURNAMENT_IDS: event,
        CAISSA_CHRONICLES_DATABASE_URL:
            `postgresql://chronicles_preview.${ref}:example@aws-0-us-east-1.pooler.supabase.com:6543/postgres`
    };
    assert.equal(chroniclesPreviewOrigin(env), 'https://' + env.VERCEL_URL);
    assert.deepEqual([...resolveChroniclesPreview(env).ids], [event]);

    for (const wrong of [
        { VERCEL_ENV: 'production' },
        { VERCEL_URL: 'other-project.vercel.app' },
        { CAISSA_CHRONICLES_PREVIEW: '0' },
        { SUPABASE_URL: 'https://jczauvkfkweuvdpurpem.supabase.co' },
        { CAISSA_CHRONICLES_TOURNAMENT_IDS: '' },
        { CAISSA_CHRONICLES_TOURNAMENT_IDS: 'invalid' },
        { CAISSA_CHRONICLES_DATABASE_URL: env.CAISSA_CHRONICLES_DATABASE_URL.replace(ref, 'another-project') },
        { CAISSA_CHRONICLES_DATABASE_URL: env.CAISSA_CHRONICLES_DATABASE_URL.replace('chronicles_preview', 'postgres') },
        { CAISSA_CHRONICLES_DATABASE_URL: env.CAISSA_CHRONICLES_DATABASE_URL + '?sslmode=disable' }
    ]) assert.equal(resolveChroniclesPreview({ ...env, ...wrong }), null);
});
