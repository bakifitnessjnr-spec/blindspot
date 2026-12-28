import { build } from 'esbuild';
import fs from 'node:fs';
for (const name of ['features', 'chain', 'routing']) {
  const out = `tests/.${name}.mjs`;
  await build({ entryPoints: [`tests/${name}.test.mjs`], bundle: true, platform: 'node', format: 'esm', outfile: out, packages: 'external', loader: { '.json': 'json' }, define: { 'import.meta.url': JSON.stringify(new URL('../tests/x', import.meta.url).href) } });
  await import('../' + out);
}
process.on('exit', () => ['features', 'chain', 'routing'].forEach((n) => fs.rmSync(`tests/.${n}.mjs`, { force: true })));
