import { rollup } from 'rollup';
import { brotliCompressSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, resolve } from 'node:path';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const ui = resolve(root, 'station');

export async function build(mode, directory) {
  if (!['split', 'single'].includes(mode)) throw new RangeError('未知构建方式');
  const bundle = await rollup({ input: resolve(ui, 'entrance.js') });
  try {
    const { output } = await bundle.write({
      dir: directory, format: 'es', inlineDynamicImports: mode === 'single',
      entryFileNames: 'chunks/[name]-[hash].js', chunkFileNames: 'chunks/[name]-[hash].js',
    });
    const assets = output.filter(entry => entry.type === 'chunk').map(entry => ({
      entry: entry.isEntry, path: '/' + entry.fileName, bytes: Buffer.byteLength(entry.code),
      brotliBytes: brotliCompressSync(entry.code).length,
      imports: entry.imports, dynamicImports: entry.dynamicImports,
      modules: Object.keys(entry.modules).map(name => basename(name)).sort(),
    }));
    const main = assets.find(asset => asset.entry);
    const html = await readFile(resolve(ui, 'index.html'), 'utf8');
    await mkdir(directory, { recursive: true });
    await writeFile(resolve(directory, 'index.html'), html.replace('__ENTRY__', main.path));
    await copyFile(resolve(ui, 'station.css'), resolve(directory, 'station.css'));
    await writeFile(resolve(directory, 'manifest.json'), JSON.stringify({ mode, assets }, null, 2));
    return { mode, assets };
  } finally {
    await bundle.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const directory = resolve(process.argv[2] ?? 'build');
  console.log(JSON.stringify(await build('split', resolve(directory, 'split')), null, 2));
  console.log(JSON.stringify(await build('single', resolve(directory, 'single')), null, 2));
}
