#!/usr/bin/env node
// Produces dist/ — a clean copy of exactly what a static host needs.
// (The app has no compile step; any static host can also serve the project root directly.)
import { cpSync, rmSync, mkdirSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
for (const p of ['index.html', 'css', 'js', 'assets']) cpSync(join(root, p), join(dist, p), { recursive: true });
writeFileSync(join(dist, '.nojekyll'), ''); // GitHub Pages: serve files as-is
const size = (p) => statSync(p).isDirectory() ? readdirSync(p).reduce((s, f) => s + size(join(p, f)), 0) : statSync(p).size;
console.log(`✔ Built dist/ (${(size(dist) / 1024).toFixed(0)} KB) — upload this folder to any static host.`);
