import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';

test('production Creator code is not imported or referenced by the independent core', async () => {
  const sourceRoot = new URL('../src/core/', import.meta.url);
  const names = (await readdir(sourceRoot)).filter(name => name.endsWith('.js'));
  const combined = (await Promise.all(names.map(name => readFile(new URL(name, sourceRoot), 'utf8')))).join('\n');
  assert.doesNotMatch(combined, /polyglot-core\.js/i);
  assert.doesNotMatch(combined, /TVLavin-Chess-Game2/i);
  assert.doesNotMatch(combined, /(?:^|[\\/])research[\\/]/i);
});
