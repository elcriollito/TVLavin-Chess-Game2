import { createServer, request } from 'node:http';
import { isIPv4 } from 'node:net';

const [address, client] = process.argv.slice(2);
const subnet = ip => ip.split('.').slice(0, 3).join('.');
if (!isIPv4(address) || !isIPv4(client) || !address.startsWith('192.168.')
    || address === client || subnet(address) !== subnet(client)) {
    throw new Error('Expected two distinct addresses on the same private /24.');
}

const authority = address + ':4384';
const origin = 'http://' + authority;
const upstreamAuthority = '127.0.0.1:4384';
const upstreamOrigin = 'http://' + upstreamAuthority;
const hopHeaders = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
    'te', 'trailer', 'transfer-encoding', 'upgrade'];

function forwardedHeaders(source) {
    const headers = { ...source };
    const nominated = String(headers.connection || '').toLowerCase().split(',').map(name => name.trim());
    for (const name of [...hopHeaders, ...nominated]) delete headers[name];
    return headers;
}

function reject(res, status) {
    res.writeHead(status, { 'Cache-Control': 'no-store' }).end();
}

const server = createServer((req, res) => {
    // The server's own LAN address is allowed for local verification.
    if (![client, address].includes(req.socket.remoteAddress) || req.headers.host !== authority) return reject(res, 403);
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) return reject(res, 405);
    if (req.headers.origin && req.headers.origin !== origin) return reject(res, 403);
    if (req.method === 'POST' && req.headers.origin !== origin) return reject(res, 403);
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) return reject(res, 400);
    let url;
    try {
        url = new URL(req.url, origin);
    } catch {
        return reject(res, 400);
    }
    if (url.origin !== origin) return reject(res, 400);
    if (url.pathname === '/__daily/session/a' || url.pathname === '/__daily/start') return reject(res, 403);

    const headers = forwardedHeaders(req.headers);
    for (const name of Object.keys(headers)) {
        if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete headers[name];
    }
    headers.host = upstreamAuthority;
    if (headers.origin) headers.origin = upstreamOrigin;
    const target = request({
        hostname: '127.0.0.1', port: 4384, method: req.method,
        path: url.pathname + url.search, headers, timeout: 15000
    }, upstream => {
        const responseHeaders = forwardedHeaders(upstream.headers);
        if (responseHeaders.location?.startsWith(upstreamOrigin + '/')) {
            responseHeaders.location = origin + responseHeaders.location.slice(upstreamOrigin.length);
        }
        res.writeHead(upstream.statusCode, responseHeaders);
        upstream.on('error', () => res.destroy());
        upstream.pipe(res);
    });
    target.on('timeout', () => target.destroy());
    target.on('error', () => {
        if (res.headersSent) res.destroy();
        else reject(res, 502);
    });
    req.on('error', () => target.destroy());
    res.on('close', () => { if (!res.writableEnded) target.destroy(); });
    req.pipe(target);
});

server.listen(4384, address, () => console.log('Daily Player B: ' + origin + '/__daily/session/b'));
