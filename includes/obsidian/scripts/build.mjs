// Builds the Obsidian plugin and its tests with esbuild.
//
// Production builds go to dist/http-md-<manifest version>/ together with the
// installable manifest, versions.json and styles.css. Older version folders
// are kept, so builds of different releases stay distinguishable.
import esbuild from 'esbuild';
import { copyFile, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

const watch = process.argv.includes('--watch');
const testsOnly = process.argv.includes('--tests');

const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
if (manifest.version !== packageJson.version) {
  console.error(
    `manifest.json version (${manifest.version}) and package.json version (${packageJson.version}) differ.`,
  );
  process.exit(1);
}

const outDir = path.join('dist', `http-md-${manifest.version}`);
const assets = ['manifest.json', 'versions.json', 'styles.css'];

const common = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  external: ['obsidian', 'electron'],
  sourcemap: true,
  logLevel: 'info',
};

async function copyAssets() {
  await mkdir(outDir, { recursive: true });
  for (const asset of assets) {
    await copyFile(asset, path.join(outDir, asset));
  }
}

if (testsOnly) {
  // Always start clean: a removed test file must not keep running from dist.
  await rm('dist/tests', { recursive: true, force: true });
  await esbuild.build({
    ...common,
    entryPoints: ['tests/*.test.ts'],
    outdir: 'dist/tests',
    outbase: 'tests',
  });
} else if (watch) {
  await copyAssets();
  const ctx = await esbuild.context({
    ...common,
    entryPoints: ['src/main.ts'],
    outfile: path.join(outDir, 'main.js'),
  });
  await ctx.watch();
} else {
  await copyAssets();
  await esbuild.build({
    ...common,
    entryPoints: ['src/main.ts'],
    outfile: path.join(outDir, 'main.js'),
  });
  console.log(`Obsidian plugin built: ${outDir}/`);
}
