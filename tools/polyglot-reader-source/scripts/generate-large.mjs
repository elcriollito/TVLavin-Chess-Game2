import { createWriteStream } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { resolve } from 'node:path';

const mib = Number(process.argv[2] ?? 256);
if (!Number.isInteger(mib) || mib < 1 || mib > 2048) throw new RangeError('MiB must be an integer from 1 to 2048');
const bytes = mib * 1024 * 1024;
const records = Math.floor(bytes / 16);
const targetDir = resolve('artifacts');
await mkdir(targetDir, { recursive: true });
const target = resolve(targetDir, `large-sorted-${mib}m.bin`);
const stream = createWriteStream(target);
const batchRecords = 65_536;
for (let base = 0; base < records; base += batchRecords) {
  const count = Math.min(batchRecords, records - base);
  const buffer = Buffer.allocUnsafe(count * 16);
  for (let offset = 0; offset < count; offset += 1) {
    const index = base + offset;
    const byte = offset * 16;
    buffer.writeBigUInt64BE(BigInt(index), byte);
    buffer.writeUInt16BE(0x031c, byte + 8);
    buffer.writeUInt16BE((index % 65_535) + 1, byte + 10);
    buffer.writeUInt32BE(index >>> 0, byte + 12);
  }
  if (!stream.write(buffer)) await once(stream, 'drain');
}
stream.end();
await once(stream, 'finish');
console.log(JSON.stringify({ target, mib, bytes, records }, null, 2));
