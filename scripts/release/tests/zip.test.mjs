import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';

import { crc32, readZip, writeZip } from '../zip.mjs';

test('crc32 matches the reference value', () => {
  assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
});

test('round-trips files, including one that does not compress', () => {
  const random = randomBytes(512);
  const entries = [
    { name: 'http-md/main.js', data: 'console.log("http-md");\n'.repeat(40) },
    { name: 'http-md/manifest.json', data: '{"id":"http-md"}\n' },
    { name: 'http-md/random.bin', data: random },
  ];
  const archive = writeZip(entries);
  const read = readZip(archive);

  assert.deepEqual(
    read.map((entry) => entry.name),
    entries.map((entry) => entry.name),
  );
  for (const [index, entry] of entries.entries()) {
    const expected = Buffer.from(entry.data);
    assert.equal(read[index].size, expected.length);
    assert.deepEqual(read[index].data, expected);
  }
  assert.equal(read[0].method, 8, 'text is deflated');
  assert.equal(read[2].method, 0, 'incompressible data is stored');
});

test('is deterministic for the same input', () => {
  const entries = [{ name: 'a.txt', data: 'same' }];
  assert.deepEqual(writeZip(entries), writeZip(entries));
});

test('rejects a buffer that is not a ZIP archive', () => {
  assert.throws(() => readZip(Buffer.from('definitely not a zip file')), /end of central directory/);
});

test('rejects a corrupted entry', () => {
  const archive = writeZip([{ name: 'a.txt', data: 'payload' }]);
  archive[30 + 'a.txt'.length] ^= 0xff;
  assert.throws(() => readZip(archive));
});
