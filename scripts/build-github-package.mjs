// Build / verify the STANDALONE GitHub capability package (D15 revised).
//
//   node scripts/build-github-package.mjs            verify (byte-exact)
//   node scripts/build-github-package.mjs --write    (re)generate
//
// The archive is produced through the product's OWN packLocus
// (validateProject + buildProject + closed manifest + LOCUS.md), so the
// committed .locus is exactly what the import path accepts. It is written
// to TWO places from ONE source of truth (packages/github-readonly/source/):
//   packages/github-readonly/locus-github-1.0.0.locus   — the repo artifact
//   public/downloads/locus-github-1.0.0.locus           — served by the built
//     app (vite public dir), so the preview acceptance page can link the
//     download directly. The PRODUCT STARTUP PATH never reads or installs
//     it: the entry appears only after the user imports the package.
//
// The generated LOCUS.md (body + manifest block) is written back into the
// source dir on --write so later runs verify the archive byte-for-byte.
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMemoryWorkspace } from '../src/product/runtime-api.js';
import { packLocus, readLocusArchive } from '../src/locus-archive.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(repoRoot, 'packages', 'github-readonly', 'source');
const artifacts = [
  join(repoRoot, 'packages', 'github-readonly', 'locus-github-1.0.0.locus'),
  join(repoRoot, 'public', 'downloads', 'locus-github-1.0.0.locus'),
];
const write = process.argv.includes('--write');

const BODY = [
  '# GitHub (read-only)',
  '',
  'Connect Locus to GitHub through GitHub\'s official remote MCP server, read-only toolset',
  '(`https://api.githubcopilot.com/mcp/x/all/readonly`). After you install this package and',
  'connect it, Locus can read pull requests, issues, files and commits of the repositories',
  'you chose — it can never write to GitHub.',
  '',
  '## Connect (one time)',
  '',
  '1. Create a fine-grained personal access token on GitHub:',
  '   github.com → Settings → Developer settings → Fine-grained personal access tokens →',
  '   "Generate new token". Resource owner = you; Repository access = "Only select',
  '   repositories" (the ones Locus may read); Permissions = "Pull requests: Read-only" and',
  '   "Contents: Read-only" (Metadata is added automatically). Add "Issues: Read-only" only',
  '   if Locus should read issues.',
  '2. After the import, Locus opens the connect form ("GitHub says: …" is this package\'s own',
  '   explanation). Paste the token there. Locus sends it only to',
  '   `https://api.githubcopilot.com/mcp/` as `Authorization: Bearer …` — never to anyone',
  '   else, never into a conversation, and it verifies the connection with a real',
  '   initialize + tools/list before it says "Connected".',
  '3. The entry appears only because you installed this package: uninstalling it removes',
  '   the entry, the connect form and the pending-reconnect state again.',
  '',
  '## 更改记录',
  '',
  '- 1.0.0（2026-12-02）：独立包首个版本（取代随产品内置的连接）',
  '',
].join('\n');

const WIN_SEP = String.fromCharCode(92);
async function collect(dir, files) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) await collect(p, files);
    else if (entry.name !== 'LOCUS.md') {
      files.set(relative(source, p).split(WIN_SEP).join('/'), await readFile(p));
    }
  }
}

const files = new Map();
await collect(source, files);
const ws = createMemoryWorkspace({ maxBytes: 4 * 1024 * 1024, maxFileBytes: 1024 * 1024 });
for (const [rel, bytes] of files) await ws.write(rel, bytes);

const packed = await packLocus({
  workspace: ws,
  root: '',
  author: 'locus-owner',
  purpose: 'GitHub official remote MCP server, read-only toolset, as an independently installable capability package.',
  body: BODY,
});
if (!packed.ok) {
  console.error(packed.diagnostics.map((d) => d.code + ': ' + d.message).join('\n'));
  process.exit(1);
}
const existing = await readFile(artifacts[0]).catch(() => null);
if (write) {
  // The LOCUS.md is the manifest render: recover it from the archive's
  // own bytes through the product reader, so source and archive agree.
  const read = await readLocusArchive(packed.bytes);
  if (!read.ok) { console.error(read.diagnostics); process.exit(1); }
  await writeFile(join(source, 'LOCUS.md'), read.locusMd);
  await mkdir(dirname(artifacts[1]), { recursive: true });
  for (const artifact of artifacts) await writeFile(artifact, packed.bytes);
  console.log('locus-github-1.0.0.locus written (' + packed.bytes.length + ' bytes, 2 copies)');
} else if (!existing || !existing.equals(packed.bytes)) {
  console.error('locus-github-1.0.0.locus differs — run with --write');
  process.exit(1);
} else {
  for (const artifact of artifacts.slice(1)) {
    const twin = await readFile(artifact).catch(() => null);
    if (!twin || !twin.equals(packed.bytes)) {
      console.error(artifact + ' differs from the source-built archive — run with --write');
      process.exit(1);
    }
  }
  console.log('locus-github-1.0.0.locus verified (' + packed.bytes.length + ' bytes, both copies)');
}
