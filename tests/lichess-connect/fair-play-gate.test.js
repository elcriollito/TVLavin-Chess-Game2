import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../js/external-fair-play-gate.js', import.meta.url), 'utf8');

function install(value) {
    const data = new Map(value ? [['caissa:fair-play:active-external-game', JSON.stringify(value)]] : []);
    const attrs = new Set();
    const window = {
        localStorage: {
            get length() { return data.size; },
            key: index => [...data.keys()][index],
            setItem: (key, value) => data.set(key, value),
            getItem: key => data.get(key) || null,
            removeItem: key => data.delete(key)
        },
        document: { documentElement: {
            setAttribute: key => attrs.add(key), removeAttribute: key => attrs.delete(key)
        } }
    };
    vm.runInNewContext(source, { window });
    return { gate: window.CaissaExternalFairPlayGate, data, attrs };
}

test('active external games block analysis and clear atomically after completion', () => {
    const installed = install({ provider: 'lichess', gameId: 'game1234', updatedAt: Date.now() });
    assert.equal(installed.gate.isBlocked(), true);
    assert.throws(() => installed.gate.assertAllowed(), error => error.code === 'EXTERNAL_ACTIVE_GAME_FAIR_PLAY');
    assert.equal(installed.attrs.has('data-external-fair-play-blocked'), true);
    installed.gate.clear('game1234');
    assert.equal(installed.gate.isBlocked(), false);
    assert.equal(installed.attrs.has('data-external-fair-play-blocked'), false);
});

test('reconciling or finishing one account cannot clear a different active account', () => {
    const { gate } = install();
    gate.mark('game0001', 'alice');
    gate.mark('game0002', 'alice');
    gate.mark('game0003', 'bob');
    gate.clear('game0001', 'alice');
    assert.deepEqual(Array.from(gate.record().gameIds), ['game0002', 'game0003']);
    gate.replace([], 'bob');
    assert.equal(gate.isBlocked(), true);
    gate.replace([], 'alice');
    assert.equal(gate.isBlocked(), false);
});

test('scoped reconciliation keeps the existing expiry and leaves unattributed markers intact', () => {
    const { gate, data } = install({ provider: 'lichess', gameIds: ['legacy01'], updatedAt: Date.now() });
    gate.mark('active01', 'alice');
    data.set('caissa:fair-play:active-external-game:expired', JSON.stringify({
        provider: 'lichess', gameIds: ['oldgame1'], updatedAt: Date.now() - 31 * 24 * 60 * 60 * 1000
    }));
    assert.deepEqual(JSON.parse(JSON.stringify(gate.scopedGames())), [{ account: 'alice', gameId: 'active01' }]);
    gate.clear('active01', 'alice');
    assert.deepEqual(Array.from(gate.record().gameIds), ['legacy01']);
});

test('analysis entry points load the gate before engine access and guard non-engine assistance', () => {
    const root = new URL('../../', import.meta.url);
    for (const path of ['mentor.html', 'opening-trainer.html', 'opening-database.html', 'scanner/index.html',
        'play-v2.html', 'play-v2-public-beta.html', 'play-v2-promotion-qa.html', 'yahoo-classic.html']) {
        const html = fs.readFileSync(new URL(path, root), 'utf8');
        assert.ok(html.indexOf('external-fair-play-gate.js') >= 0, `${path} loads the fair-play gate`);
        assert.ok(html.indexOf('external-fair-play-gate.js') < html.indexOf('engine-adapter.js'), `${path} gates before engine`);
    }
    assert.match(fs.readFileSync(new URL('endgame-tablebase.html', root), 'utf8'), /external-fair-play-gate\.js/u);
    assert.match(fs.readFileSync(new URL('js/tablebase/page.js', root), 'utf8'), /CaissaExternalFairPlayGate\?\.assertAllowed/u);
    assert.match(fs.readFileSync(new URL('js/mentor/mentor-explorer.js', root), 'utf8'), /CaissaExternalFairPlayGate\?\.assertAllowed/u);
    assert.match(fs.readFileSync(new URL('js/opening-database.js', root), 'utf8'), /CaissaExternalFairPlayGate\?\.assertAllowed/u);
});
