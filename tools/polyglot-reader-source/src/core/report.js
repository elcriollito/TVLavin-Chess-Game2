function jsonSafe(value) {
  if (typeof value === 'bigint') return value.toString(16).padStart(16, '0');
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonSafe(item)]));
  return value;
}

export function createValidationReport({ fileName = null, structure, positions = [], toolVersion = '0.1.0' }) {
  if (!structure) throw new TypeError('structure result required');
  return Object.freeze(jsonSafe({
    schema: 'caissa-polyglot-validation/v1',
    toolVersion,
    generatedAt: new Date().toISOString(),
    file: { name: fileName, bytes: structure.fileBytes, sha256: structure.sha256 },
    scope: { structuralScan: 'complete', positionChecks: positions.length },
    structure,
    positions,
    limitations: [
      'Structural validity does not prove legality for unknown keys.',
      'A Polyglot key is not reversible to an original board or game history.',
      'Unsorted books are diagnosed but not repaired or indexed in Stage 1.',
    ],
  }));
}

export function stringifyReport(report, space = 2) {
  return JSON.stringify(jsonSafe(report), null, space);
}
