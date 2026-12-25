import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
// Published main through #188, including its Vary headers for Markdown.
const productionBaseline = 'ca156d071304417875d04fdc561a25ec0571df17';
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() && !['node_modules', '.git', '.vercel'].includes(entry.name)
        ? walk(path.join(dir, entry.name)) : entry.isFile() ? [path.join(dir, entry.name)] : []);

test('protected architecture and direct dependencies stay at the published baseline', () => {
    const changed = execFileSync('git', ['diff', '--name-only', productionBaseline], { encoding: 'utf8' }).replaceAll('\\', '/');
    for (const file of [
        'docs/architecture/PLAY_CURRENT_STATE_AUDIT.md',
        'docs/architecture/CAISSA_SIMPLIFIED_PLAY_ARCHITECTURE.md',
        'docs/architecture/PLAY_MIGRATION_AND_COMPATIBILITY_PLAN.md',
        'server.js', 'vercel.json', 'yahoo-classic.html'
    ]) assert(!changed.includes(file), file);
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    const baseline = JSON.parse(execFileSync('git', ['show', `${productionBaseline}:package.json`], { encoding: 'utf8' }));
    assert.deepEqual(pkg.dependencies, baseline.dependencies);
    assert.deepEqual(pkg.devDependencies, baseline.devDependencies);
});

test('freeze the independently reviewed security lockfile and verify the production graph against main', () => {
    // 0c490961 patched the Cheerio test parser and semver. Pin the complete
    // Git blob, including every integrity value, even after a squash merge.
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    assert.equal(git('rev-parse', productionBaseline + ':package-lock.json'), '7a1ba5bfe0922f5e59720a02f4cfba45d1b156e7');
    assert.equal(git('hash-object', 'package-lock.json'), 'fa73df11e2230e6a6e055e44cc2fc19cca1a2525');
    const before = JSON.parse(git('show', productionBaseline + ':package-lock.json')).packages;
    const after = JSON.parse(fs.readFileSync('package-lock.json', 'utf8')).packages;
    assert.deepEqual(after[''], { ...before[''], hasInstallScript: true });
    assert.equal(before['node_modules/semver'].version, '7.8.5');
    assert.equal(after['node_modules/semver'].version, '7.8.6');
    for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (name === '' || name === 'node_modules/semver') continue;
        if ((before[name] && !before[name].dev) || (after[name] && !after[name].dev)) {
            assert.deepEqual(after[name], before[name], name);
        }
    }
});

test('only the remaining documented browser characterization skip exists and no only marker exists', () => {
    const browser = walk(path.join(root, 'tests/browser')).filter(file => file.endsWith('.spec.js'));
    const skips = [];
    for (const file of browser) {
        const source = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /\b(?:test|describe)\.only\b/, path.relative(root, file));
        for (const match of source.matchAll(/\btest\.skip\s*\(\s*(['"`])([^\n]+?)\1/g)) skips.push(match[2]);
    }
    assert.deepEqual(skips.sort(), [
        'repetition and fifty-move Play sequences — legacy Play has no public history injection'
    ].sort());
});

test('test fixtures do not leak into production registration', () => {
    const production = ['index.html', 'app.js', ...walk(path.join(root, 'js')).filter(file => file.endsWith('.js'))];
    for (const file of production) {
        const source = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /tests[\\/]play[\\/]|tests[\\/]browser[\\/]|play-regression-manifest/, path.relative(root, file));
    }
});

test('static gate owns generated artifact cleanup through the repository contract', () => {
    const runner = fs.readFileSync(path.join(root, 'scripts/run-play-static-guards.mjs'), 'utf8');
    const contract = fs.readFileSync(path.join(root, 'scripts/regression-contracts.mjs'), 'utf8');
    assert.match(runner, /cleanGeneratedOutputs\(process\.cwd\(\)\)/);
    for (const relative of ['playwright-report', 'test-results', 'coverage', 'tmp']) {
        assert(contract.includes(relative), relative);
    }
});

test('regression sources contain no arbitrary network target, inline handler, or production registration', () => {
    const files = [
        'scripts/run-play-regression.mjs', 'scripts/run-play-static-guards.mjs', 'scripts/play-regression-result.mjs',
        'tests/play/play-regression-manifest.js',
        'tests/browser/regression-play-hard-invariants.spec.js', 'tests/browser/regression-play-smoke.spec.js'
    ];
    for (const file of files) {
        const source = fs.readFileSync(file, 'utf8');
        assert.doesNotMatch(source, /https?:\/\//, file);
        assert.doesNotMatch(source, /on(?:click|load|error)\s*=/i, file);
    }
});
