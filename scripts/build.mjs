import { build } from 'esbuild';
import fs from 'node:fs';
fs.mkdirSync('dist', { recursive: true });
await build({ entryPoints: ['src/app.js'], bundle: true, format: 'esm', minify: true, outfile: 'dist/app.js', loader: { '.json': 'json' } });
for (const f of ['index.html', 'style.css']) fs.copyFileSync('src/' + f, 'dist/' + f);
console.log('built', (fs.statSync('dist/app.js').size / 1e6).toFixed(1), 'MB');
