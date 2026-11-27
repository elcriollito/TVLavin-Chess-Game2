import { registerHooks } from 'node:module';
import net from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

if (process.env.CAISSA_LOCAL_TEST_DEPS) {
    const root = new URL('../../../', import.meta.url).href;
    const deps = pathToFileURL(resolve(process.env.CAISSA_LOCAL_TEST_DEPS, 'package.json')).href;
    registerHooks({
        resolve(specifier, context, next) {
            const bare = /^[a-zA-Z@]/u.test(specifier) && !specifier.includes(':');
            return bare && context.parentURL?.startsWith(root)
                ? next(specifier, { ...context, parentURL: deps })
                : next(specifier, context);
        }
    });
}
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    const host = typeof options === 'number' ? args[1] : options?.host;
    if (host !== '127.0.0.1') throw new Error('Chronicles QA allows only IPv4 loopback connections.');
    return connect.apply(this, args);
};
