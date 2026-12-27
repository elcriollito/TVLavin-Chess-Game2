// cheerio-select 2 and css-select 5 use the DomUtils.isTag re-export removed
// in domutils 4. Keep the patched 4.x traversals and expose domhandler's own
// predicate to these test-only consumers. Remove once Cheerio supports v4.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const entry = resolve('node_modules/domutils/dist/index.js');
if (existsSync(entry)) {
    if (realpathSync(entry) !== resolve(realpathSync('.'), 'node_modules/domutils/dist/index.js')) {
        throw new Error('Unexpected domutils installation path');
    }
    const source = readFileSync(entry, 'utf8');
    const extra = 'export { isTag } from "domhandler";\n';
    const original = source.startsWith(extra) ? source.slice(extra.length) : source;
    if (createHash('sha256').update(original).digest('hex') !==
        '8833c2c735d646f1e60989bad8a9fb7fcfc482bafd0333a44b19763b112bc8fa') {
        throw new Error('Review Cheerio compatibility before changing domutils');
    }
    if (source === original) writeFileSync(entry, extra + original);
    const { load } = await import('cheerio');
    const $ = load('<main><p>alpha</p><p>beta</p></main>');
    if ($('main > p:first').text() !== 'alpha' || $('p').last().text() !== 'beta') {
        throw new Error('Cheerio selector compatibility failed');
    }
}
