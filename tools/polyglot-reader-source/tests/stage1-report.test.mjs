import test from 'node:test';
import assert from 'node:assert/strict';
import { Blob } from 'node:buffer';
import { createValidationReport, stringifyReport, validateStructure } from '../src/core/index.js';

test('JSON report keeps structural and contextual scopes separate', async () => {
  const structure = await validateStructure(new Blob([new Uint8Array(15)]));
  const report = createValidationReport({ fileName: 'bad.bin', structure, positions: [] });
  const parsed = JSON.parse(stringifyReport(report));
  assert.equal(parsed.structure.status, 'fail');
  assert.equal(parsed.scope.positionChecks, 0);
  assert.equal(parsed.positions.length, 0);
  assert.match(parsed.limitations[0], /does not prove legality/i);
});
