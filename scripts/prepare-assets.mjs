import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

await cp(
  new URL('../node_modules/@mediapipe/tasks-vision/wasm/', import.meta.url),
  new URL('../public/mediapipe/wasm/', import.meta.url),
  { recursive: true },
);

// The pinned ArUco package attaches exports to top-level "this".
// Adapt its two browser modules to ESM, leaving detector behavior intact.
const upstream = new URL('../node_modules/js-aruco2/src/', import.meta.url);
const vendor = new URL('../src/vendor/', import.meta.url);
await mkdir(vendor, { recursive: true });

for (const [file, replacements] of [
  ['cv', [['this.CV = CV;', 'export { CV };']]],
  ['aruco', [
    ["var CV = this.CV || require('./cv').CV;", "import { CV } from './cv.mjs';"],
    ['this.AR = AR;', 'export { AR };'],
  ]],
]) {
  let source = await readFile(new URL(`${file}.js`, upstream), 'utf8');
  for (const [from, to] of replacements) {
    if (!source.includes(from)) throw new Error(`Unexpected js-aruco2 module: ${file}`);
    source = source.replace(from, to);
  }
  await writeFile(new URL(`${file}.mjs`, vendor), source);
}
