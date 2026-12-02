import assert from 'node:assert/strict';
import test from 'node:test';
import handler from '../../api/lichess/board.js';
import { encryptLichessSecret } from '../../api/_lib/lichess-crypto.js';

const env = { CAISSA_LICHESS_CONNECT_ENABLED: '1', CAISSA_LICHESS_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64') };
const owner = 'user_qa';
const token = encryptLichessSecret('upstream-token', `token:${owner}:qauser`, env);
const connection = { lichess_user_id: 'qauser', lichess_username: 'QAUser',
    token_ciphertext: token.ciphertext, token_iv: token.iv, token_tag: token.tag };

async function request(action, { method = 'GET', body, fetchImpl, store } = {}) {
    const req = { method, headers: {}, query: { action }, body };
    const res = {
        setHeader() {},
        status(statusCode) { this.statusCode = statusCode; return this; },
        json(payload) { this.payload = payload; return this; }
    };
    await handler(req, res, {
        env, fetchImpl, authenticate: async () => ({ authenticated: true, userId: owner }),
        rateLimit: () => ({ allowed: true }),
        store: { connectionForUser: async userId => { assert.equal(userId, owner); return connection; }, ...store }
    });
    return res;
}

test('correspondence seek uses a bounded JSON request and preserves the upstream acknowledgement', async () => {
    const response = await request('seek', {
        method: 'POST', body: { days: 3, rated: false },
        fetchImpl: async (url, init) => {
            assert.equal(String(url), 'https://lichess.org/api/board/seek');
            const form = new URLSearchParams(init.body);
            assert.equal(form.get('days'), '3');
            assert.equal(form.get('variant'), 'standard');
            return Response.json({ id: 'Seek1234' });
        }
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.payload, { id: 'Seek1234' });
});

test('challenge responses use the fixed official endpoint and allowlisted operations', async () => {
    for (const operation of ['accept', 'decline', 'cancel']) {
        const response = await request('challenge', {
            method: 'POST', body: { operation, challengeId: 'AbCd1234' },
            fetchImpl: async (url, init) => {
                assert.equal(String(url), `https://lichess.org/api/challenge/AbCd1234/${operation}`);
                assert.equal(init.method, 'POST');
                return Response.json({ ok: true });
            }
        });
        assert.equal(response.statusCode, 200);
    }
    const invalid = await request('challenge', {
        method: 'POST', body: { operation: 'unknown', challengeId: 'AbCd1234' },
        fetchImpl: () => assert.fail('Invalid operation reached upstream')
    });
    assert.equal(invalid.statusCode, 400);
});

test('history persists only completed Lichess records and projects the upstream clock', async () => {
    let saved;
    const game = {
        id: 'Game1234', status: 'mate', winner: 'white', speed: 'rapid', clock: { initial: 600, increment: 5 }, rated: true,
        players: { white: { user: { id: 'qauser' } }, black: { user: { id: 'rival', name: 'Rival' } } }
    };
    const response = await request('history', {
        fetchImpl: async url => {
            assert.equal(new URL(url).pathname, '/api/games/user/QAUser');
            return new Response([game, { ...game, id: 'Playing1', status: 'started' }, { ...game, id: 'Aborted1', status: 'aborted' }]
                .map(entry => JSON.stringify(entry)).join('\n'));
        },
        store: {
            saveGames: async rows => { saved = rows; },
            gamesForUser: async id => {
                assert.equal(id, owner);
                return [...saved, { ...saved[0], external_game_id: 'Playing0', status: 'active' }];
            }
        }
    });
    assert.equal(response.statusCode, 200);
    assert.equal(saved.length, 1);
    assert.equal(response.payload.games.length, 1);
    assert.equal(saved[0].opponent_name, 'Rival');
    assert.equal(saved[0].player_color, 'white');
    assert.equal(saved[0].provider, 'lichess');
    assert.deepEqual(response.payload.games[0].time_control, { limit: 600, increment: 5, days: undefined });
});
