import { build } from 'esbuild';
import fs from 'node:fs';
fs.mkdirSync('dist', { recursive: true });
await build({ entryPoints: ['src/app.js', 'src/routing.js'], bundle: true, format: 'esm', minify: true, splitting: true, outdir: 'dist', loader: { '.json': 'json' } });
// A version on each link stops a browser mixing an old file with a new page.
const stamp = Date.now().toString(36);
fs.copyFileSync('src/style.css', 'dist/style.css');
fs.writeFileSync('dist/index.html', fs.readFileSync('src/index.html', 'utf8').replace('style.css', `style.css?v=${stamp}`).replace('app.js', `app.js?v=${stamp}`));
fs.writeFileSync('dist/routing.html', fs.readFileSync('src/routing.html', 'utf8').replace('style.css', `style.css?v=${stamp}`).replace('routing.js', `routing.js?v=${stamp}`));
// The agent page: static files as they are, plus its actions bundled with the app's own code.
fs.cpSync('agent', 'dist/agent', { recursive: true });
await build({ entryPoints: { 'site-actions': 'src/agent-actions.js' }, bundle: true, format: 'esm', minify: true, splitting: true, outdir: 'dist/agent', loader: { '.json': 'json' } });
// GitHub Pages skips dot folders unless Jekyll is off.
fs.writeFileSync('dist/.nojekyll', '');
console.log('built, first load', (fs.statSync('dist/app.js').size / 1e3).toFixed(0), 'kB');
