// Build / verify the TEST ONLY github-all-readonly acceptance archive with
// the product's own packLocus (validateProject + buildProject + closed
// manifest + LOCUS.md + zip). From the Product root after running `npm ci`:
//
//   node tests/fixtures/mcp-source/build-github-all-readonly.mjs          # verify
//   node tests/fixtures/mcp-source/build-github-all-readonly.mjs --write  # rebuild
//
// Inputs: the package directory (every file except LOCUS.md) and the prose
// body of its LOCUS.md (everything before the manifest fence). packLocus
// validates the project and generates the manifest and the LOCUS.md carried
// by the archive. --write copies that LOCUS.md back over the source one and
// writes tests/fixtures/github-all-readonly.locus; without it the committed
// archive and LOCUS.md must be byte-identical to a fresh pack.
//
// Unlike the two acceptance fixtures this package is not used by any
// automated test: its server is GitHub's real all-toolset read-only MCP
// endpoint and needs a token only the owner enters (in the page, never in
// the repo).
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  packLocus, parseLocusMd, readLocusArchive, LOCUS_LIMITS,
} from '../../../src/locus-archive.js';
import { createMemoryWorkspace } from '../../../src/product/runtime-api.js';

const source = dirname(fileURLToPath(import.meta.url));
const ID = 'github-all-readonly';
const VERSION = '1.0.0';
const AUTHOR = 'locus-owner';
const PURPOSE = 'TEST ONLY acceptance package: GitHub\'s official all-toolset read-only MCP '
  + 'server (https://api.githubcopilot.com/mcp/x/all/readonly) for the owner-run real-service acceptance.';
const project = join(source, ID + '-' + VERSION);
const archive = join(source, '..', ID + '.locus');
const FENCE = '```locus-manifest';

function fail(message) {
  throw new Error(ID + ': ' + message
    + ' — rebuild with: node tests/fixtures/mcp-source/build-github-all-readonly.mjs --write');
}

async function collect(directory, files) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collect(path, files);
    else if (entry.name !== 'LOCUS.md') {
      files.set(relative(project, path).split(sep).join('/'), await readFile(path));
    }
  }
}

const files = new Map();
await collect(project, files);
const workspace = createMemoryWorkspace({
  maxBytes: LOCUS_LIMITS.maxTotalBytes,
  maxFileBytes: LOCUS_LIMITS.maxFileBytes,
});
for (const [path, bytes] of files) await workspace.write(path, bytes);

const writing = process.argv.includes('--write');
const committedLocusMd = await readFile(join(project, 'LOCUS.md'), 'utf8');
const parsed = parseLocusMd(committedLocusMd);
// The very first --write starts from a body-only LOCUS.md: no manifest
// block exists yet, so there is nothing to parse or cross-check.
const firstWrite = writing && !parsed.ok && parsed.diagnostics.length === 1
  && parsed.diagnostics[0].code === 'locus_manifest_missing';
if (!parsed.ok && !firstWrite) {
  fail('LOCUS.md does not parse: ' + JSON.stringify(parsed.diagnostics));
}
if (parsed.ok) {
  const header = { id: ID, version: VERSION, author: AUTHOR, purpose: PURPOSE };
  for (const [field, expected] of Object.entries(header)) {
    if (parsed.manifest[field] !== expected) {
      fail('LOCUS.md ' + field + ' is ' + JSON.stringify(parsed.manifest[field])
        + ', this script packs ' + JSON.stringify(expected));
    }
  }
}
const fence = committedLocusMd.lastIndexOf(FENCE);
if (parsed.ok && fence <= 0) fail('LOCUS.md has no manifest fence to take the body from');
// The body is everything before the fence — exactly what renderLocusMd
// wrote ahead of the manifest block.
const body = parsed.ok ? committedLocusMd.slice(0, fence) : committedLocusMd;

const packed = await packLocus({ workspace, root: '', author: AUTHOR, purpose: PURPOSE, body });
if (!packed.ok) fail('packLocus refused the project: ' + JSON.stringify(packed.diagnostics));
const packedPaths = packed.manifest.files.map((f) => f.path);
if (JSON.stringify(packedPaths) !== JSON.stringify([...files.keys()].sort())) {
  fail('the packed file list differs from the package directory: '
    + JSON.stringify(packedPaths) + ' vs ' + JSON.stringify([...files.keys()].sort()));
}
const read = await readLocusArchive(packed.bytes);
if (!read.ok) fail('the fresh archive does not read back: ' + JSON.stringify(read.diagnostics));

const sha256 = createHash('sha256').update(packed.bytes).digest('hex');
if (writing) {
  await writeFile(join(project, 'LOCUS.md'), read.locusMd);
  await writeFile(archive, packed.bytes);
  console.log(ID + ' written: ' + packed.bytes.byteLength + ' bytes, sha256 ' + sha256);
} else {
  const committed = await readFile(archive);
  if (!committed.equals(Buffer.from(packed.bytes))) {
    fail('the committed archive differs from a fresh pack');
  }
  if (committedLocusMd !== read.locusMd) fail('the committed LOCUS.md differs from the packed one');
  console.log(ID + ' verified: ' + packed.bytes.byteLength + ' bytes, sha256 ' + sha256);
}
for (const f of packed.manifest.files) console.log('  ' + f.path + '  ' + f.size + '  ' + f.sha256);
