import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const loopback = '127.0.0.1';

test('FICS bridge forwards synthetic traffic without logging payloads or the peer close reason', { timeout: 12000 }, async t => {
    const reservation = net.createServer();
    reservation.listen(0, loopback);
    await once(reservation, 'listening');
    const port = reservation.address().port;
    const tcp = net.createServer();
    tcp.listen(0, loopback);
    await once(tcp, 'listening');
    const connected = once(tcp, 'connection');
    await new Promise(resolve => reservation.close(resolve));
    const bridge = spawn(process.execPath, [fileURLToPath(new URL('../gateway/fics-local-node/fics-gateway.cjs', import.meta.url))], {
        env: { ...process.env, FICS_HOST: loopback, FICS_PORT: String(tcp.address().port),
            FICS_GATEWAY_HOST: loopback, FICS_GATEWAY_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
    });
    let logs = '';
    let peer;
    let browser;
    t.after(() => {
        browser?.terminate();
        peer?.destroy();
        tcp.close();
        bridge.kill();
    });
    for (const stream of [bridge.stdout, bridge.stderr]) stream.on('data', chunk => { logs += chunk; });
    const waitForLog = async text => {
        for (let i = 0; i < 200; i++) {
            if (logs.includes(text)) return;
            assert.equal(bridge.exitCode, null);
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        assert.fail('Did not observe ' + text);
    };
    await waitForLog('WebSocket server listening');
    browser = new WebSocket('ws://' + loopback + ':' + port + '/ws');
    await once(browser, 'open');
    [peer] = await connected;
    const banner = once(browser, 'message');
    peer.write('synthetic_TCP_banner');
    assert.equal(String((await banner)[0]), 'synthetic_TCP_banner');
    const command = 'synthetic_browser_♞';
    const received = new Promise((resolve, reject) => {
        let line = '';
        peer.setEncoding('utf8');
        peer.on('data', chunk => {
            line += chunk;
            if (line.includes('\n')) resolve(line);
        });
        peer.once('error', reject);
    });
    browser.send(command);
    assert.equal(await received, command + '\n');
    browser.close(1000, 'synthetic_close_reason');
    await waitForLog('WS client disconnected');
    await waitForLog('Session cleaned up');
    assert.ok(logs.includes('(' + Buffer.byteLength(command) + ' bytes)'));
    assert.doesNotMatch(logs, /synthetic_/);
    assert.doesNotMatch(logs, /WS client connected: .*127\.0\.0\.1/);
});
