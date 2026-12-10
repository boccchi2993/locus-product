// Focused official-catalog download retry behavior. This suite exercises
// only the catalog client (mocked responses), not the relay's destination
// policy or any other permission/security boundary.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { downloadOfficialCapability } from '../src/official-capabilities.js';

const assetUrl = 'https://github.com/boccchi2993/locus-example-capabilities/releases/download/fixture%401.0.0/fixture-1.0.0.locus';
const bytes = new Uint8Array([1, 2, 3, 4]);
const entry = {
  name: 'Fixture', downloadUrl: assetUrl,
  sha256: createHash('sha256').update(bytes).digest('hex'),
};
const originalFetch = globalThis.fetch;

try {
  let count = 0;
  globalThis.fetch = async (_url, options) => {
    count++;
    assert.equal(options.credentials, 'omit');
    if (count === 1) throw new TypeError('Failed to fetch');
    return new Response(bytes);
  };
  await assert.rejects(downloadOfficialCapability(entry), (error) =>
    error.retryable === true && /interrupted.*retry/i.test(error.message));
  assert.deepEqual(await downloadOfficialCapability(entry), bytes);
  assert.equal(count, 2);
  console.log('PASS transient download interruption is retryable and second fetch verifies bytes');

  globalThis.fetch = async () => new Response(null, { status: 404 });
  await assert.rejects(downloadOfficialCapability(entry), (error) =>
    error.code === 'asset_unavailable' && error.retryable !== true && /currently unavailable/.test(error.message));
  console.log('PASS missing official release asset is non-retryable with a specific cause');

  globalThis.fetch = async () => new Response(bytes);
  await assert.rejects(downloadOfficialCapability({ ...entry, sha256: '0'.repeat(64) }), (error) =>
    error.code === 'checksum_mismatch' && error.retryable !== true && /SHA-256/.test(error.message));
  console.log('PASS checksum mismatch is refused and never marked retryable');
} finally {
  globalThis.fetch = originalFetch;
}
