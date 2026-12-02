import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test('real local HTTP routes accept browser OAuth returns and keep exchanges authenticated', { timeout: 20_000 }, async t => {
    const listener = http.createServer().listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const { port } = listener.address();
    await new Promise(resolve => listener.close(resolve));
    const origin = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ['server.js'], {
        cwd: new URL('../../', import.meta.url),
        env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', NODE_ENV: 'test',
            CAISSA_LICHESS_CONNECT_ENABLED: '1', CAISSA_LICHESS_BASE_URL: origin,
            CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64') },
        stdio: ['ignore', 'pipe', 'pipe']
    });
    let logs = '';
    child.stdout.on('data', data => { logs += data; });
    child.stderr.resume();
    t.after(async () => {
        if (child.exitCode !== null) return;
        const closed = once(child, 'exit');
        child.kill();
        await closed;
    });
    const request = (path, init) => fetch(origin + path, { ...init, redirect: 'manual', signal: AbortSignal.timeout(5000) });
    let ready = false;
    for (let attempt = 0; attempt < 100 && !ready; attempt++) {
        ready = await request('/api/lichess/connect?action=config').then(res => res.ok, () => false);
        if (!ready) await delay(50);
    }
    assert.equal(ready, true);

    const state = 'Q'.repeat(43);
    const code = 'SYNTHETIC_TEST_CODE';
    for (const path of [
        '/api/lichess/callback?',
        '/api/lichess/connect?',
        '/api/lichess/connect?action=callback&'
    ]) {
        const reply = await request(`${path}code=${code}&state=${state}`);
        assert.equal(reply.status, 303);
        assert.equal(reply.headers.get('referrer-policy'), 'no-referrer');
        assert.match(reply.headers.get('cache-control'), /no-store/u);
        const landing = new URL(reply.headers.get('location'), origin);
        assert.equal(landing.pathname, '/lichess');
        const fragment = new URLSearchParams(landing.hash.slice(1));
        assert.equal(fragment.get('lichessReturn'), '1');
        assert.equal(fragment.get('code'), code);
        assert.equal(fragment.get('state'), state);
    }
    const cancelled = await request(`/api/lichess/callback?error=access_denied&state=${state}`);
    assert.equal(cancelled.status, 303);
    assert.equal(new URLSearchParams(new URL(cancelled.headers.get('location'), origin).hash.slice(1)).get('error'), 'access_denied');
    for (const path of [
        `/api/lichess/callback?code=${code}`,
        `/api/lichess/connect?code=${code}&state=invalid`,
        `/api/lichess/callback?code=${code}&state=${state}&state=${state}`
    ]) {
        const reply = await request(path);
        assert.equal(reply.status, 303);
        assert.equal(reply.headers.get('location'), '/lichess?connection=invalid_state');
    }
    const ambiguous = await request(`/api/lichess/callback?code=${code}&state=${state}&error=access_denied`);
    assert.equal(ambiguous.headers.get('location'), '/lichess?connection=invalid_code');
    const blockedMethod = await request('/api/lichess/callback', { method: 'POST' });
    assert.equal(blockedMethod.status, 405);
    assert.equal(blockedMethod.headers.get('allow'), 'GET');
    const blockedExchange = await request('/api/lichess/connect?action=callback', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state, code })
    });
    assert.equal(blockedExchange.status, 401);
    const status = await request('/api/lichess/connect');
    assert.equal(status.status, 401);
    assert.ok(!logs.includes(state) && !logs.includes(code), 'request logs must omit OAuth parameters');
});
