// Builds the extension and tests with esbuild.
import esbuild from 'esbuild';

const watch = process.argv.includes('--watch');
const testsOnly = process.argv.includes('--tests');

const common = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  external: ['vscode'],
  sourcemap: true,
  logLevel: 'info',
};

if (!testsOnly) {
  if (watch) {
    const ctx = await esbuild.context({
      ...common,
      entryPoints: ['src/extension.ts'],
      outfile: 'dist/extension.js',
    });
    await ctx.watch();
  } else {
    await esbuild.build({
      ...common,
      entryPoints: ['src/extension.ts'],
      outfile: 'dist/extension.js',
    });
  }
}

if (!watch) {
  await esbuild.build({
    ...common,
    entryPoints: ['tests/*.test.ts'],
    outdir: 'dist/tests',
    outbase: 'tests',
  });
}
