// Build / verify the both-prompt GitHub fixture package (TEST ONLY).
//
//   node tests/fixtures/mcp-source/build-github-prompt.mjs            verify (byte-exact)
//   node tests/fixtures/mcp-source/build-github-prompt.mjs --write    (re)generate
//
// The archive is produced through the product's OWN packLocus
// (validateProject + buildProject + closed manifest + LOCUS.md), so the
// committed .locus is exactly what the import path accepts. The generated
// LOCUS.md (body + manifest block) is written back into the source dir so
// rebuild.mjs can verify the archive byte-for-byte.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryWorkspace } from '../../../src/product/runtime-api.js';
import { packLocus } from '../../../src/locus-archive.js';

const source = dirname(fileURLToPath(import.meta.url));
const name = 'github-prompt-1.0.0';
const root = join(source, name);
const archive = join(source, '..', name + '.locus');
const write = process.argv.includes('--write');

const BODY = [
  '# GitHub (prompt fixture)',
  '',
  'TEST ONLY fixture for the D15 browser gate: one GitHub MCP server whose credential ships both prompt scenarios (firstConnect + credentialRejected).',
  '',
  '## 更改记录',
  '',
  '- 1.0.0（2026-12-01）：验收用首个版本',
  '',
].join('\n');

const WIN_SEP = String.fromCharCode(92);
async function collect(dir, files) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) await collect(p, files);
    else if (entry.name !== 'LOCUS.md') {
      files.set(relative(root, p).split(WIN_SEP).join('/'), await readFile(p));
    }
  }
}

const files = new Map();
await collect(root, files);
const ws = createMemoryWorkspace({ maxBytes: 4 * 1024 * 1024, maxFileBytes: 1024 * 1024 });
for (const [rel, bytes] of files) await ws.write(rel, bytes);

const packed = await packLocus({
  workspace: ws,
  root: '',
  author: 'locus-owner',
  purpose: 'TEST ONLY: GitHub MCP server credential with both prompt scenarios (D15 browser gate).',
  body: BODY,
});
if (!packed.ok) {
  console.error(packed.diagnostics.map((d) => d.code + ': ' + d.message).join('\n'));
  process.exit(1);
}
const existing = await readFile(archive).catch(() => null);
if (write) {
  // The LOCUS.md is the manifest render: recover it from the archive's
  // own bytes through the product reader, so source and archive agree.
  const { readLocusArchive } = await import('../../../src/locus-archive.js');
  const read = await readLocusArchive(packed.bytes);
  if (!read.ok) { console.error(read.diagnostics); process.exit(1); }
  await writeFile(join(root, 'LOCUS.md'), read.locusMd);
  await writeFile(archive, packed.bytes);
  console.log(name + ' written (' + packed.bytes.length + ' bytes)');
} else if (!existing || !existing.equals(packed.bytes)) {
  console.error(name + ' archive differs — run with --write');
  process.exit(1);
} else {
  console.log(name + ' verified');
}
void mkdir;
