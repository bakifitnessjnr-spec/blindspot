// Drives the real page with the network layer swapped for canned data.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
const { chromium } = await import('playwright-core');
const fakeNet = `
let cb=()=>{}; export const onTraffic=f=>cb=f; export const connect=async()=>{}; export const rpc=null; let fails=1; export const backupPools=async()=>[];
export const proveRoute=async()=>({direct:'203.0.113.7',mixed:'198.51.100.20'});
export const tryBypass=async()=>true;
let seed=7; const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
export const market=async(p)=>{
 const rel={base_token:{data:{id:'bsc_0x000000000000000000000000000000000000beef'}},dex:{data:{id:'pancakeswap_v2'}}};
 if(p.includes('ohlcv')){let c=1; return {data:{attributes:{ohlcv_list:Array.from({length:96},(_,i)=>{const o=c; c=Math.max(.2,c*(1+(rnd()-.47)*.12)); return [1798000000+i*3600,o,Math.max(o,c)*1.02,Math.min(o,c)*.98,c,rnd()*9000]}).reverse()}}};}
 if(p.includes('trades')) return {data:Array.from({length:60},(_,i)=>({attributes:{tx_from_address:'0x'+String(i%9).repeat(40),to_token_address:rnd()>.5?'0x000000000000000000000000000000000000beef':'0xbnb',volume_in_usd:String(20+rnd()*500),block_number:Math.floor(i/3),block_timestamp:new Date(1798000000000+i*60000).toISOString(),tx_hash:'0xabc'}}))};
 if(p.includes('info') && fails-->0) throw new Error('api.geckoterminal.com: it is rate limiting this mixnet exit.');
 if(p.includes('info')) return {data:{attributes:{holders:{count:812,distribution_percentage:{top_10:'63'}}}}};
 if(p.includes('new_pools')) return {data:[{attributes:{name:'GOOD / WBNB',reserve_in_usd:'22000',transactions:{h1:{buys:40,sells:21}}},relationships:rel},{attributes:{name:'THIN / WBNB',reserve_in_usd:'900',transactions:{h1:{buys:2,sells:0}}},relationships:rel}]};
 return {data:[{attributes:{address:'0xpool',reserve_in_usd:'84000',base_token_price_usd:'1.2',volume_usd:{h24:'120000'},transactions:{h1:{buyers:4,sellers:19}},pool_created_at:'2026-12-20T00:00:00Z'},relationships:rel}]};
};`;
const fake = { name: 'fake', setup(b) {
  b.onResolve({ filter: /\.\/(net|chain)\.js$/ }, (a) => a.importer.endsWith('app.js') ? { path: a.path, namespace: 'fake' } : null);
  b.onLoad({ filter: /net/, namespace: 'fake' }, () => ({ contents: fakeNet }));
  b.onLoad({ filter: /chain/, namespace: 'fake' }, () => ({ resolveDir: path.resolve('src'), contents: `
    export {findings,changes} from '${path.resolve('src/chain.js')}';
    export const findMarket=async()=>({}); export const bnbPrice=async()=>600;
    export const simulateExit=async(r,m,usd)=>({ran:true,stage:0,usdIn:usd,usdBack:usd*(usd>600?.7:.96),loss:usd>600?.3:.04});
    export const position=async()=>({qty:1200,quotes:[{part:25,usd:300},{part:50,usd:580},{part:100,usd:1100}]});
    export const inspect=async()=>({token:'0x000000000000000000000000000000000000bEEF',name:'<img src=x>',symbol:'DEMO',owner:'0x1',renounced:false,ownerShare:.12,proxy:false,at:Date.parse('2026-12-28T06:00:00Z'),
      traps:[{id:'fee',label:'Tax can be changed',found:['setFee(uint256)']}],market:{pair:'0x2',quote:'BNB',liquidityUsd:84000,lpBurned:.1},exit:{ran:true,stage:0,usdIn:500,usdBack:462,loss:.076}});` }));
} };
await build({ entryPoints: ['src/app.js'], bundle: true, format: 'iife', outfile: '/tmp/ui/app.js', plugins: [fake], loader: { '.json': 'json' } });
fs.copyFileSync('src/style.css', '/tmp/ui/style.css');
fs.writeFileSync('/tmp/ui/index.html', fs.readFileSync('src/index.html', 'utf8').replace('type="module" ', 'defer '));
fs.mkdirSync('/tmp/ui', { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
for (const [w, h, name] of [[1200, 900, 'desk'], [390, 800, 'phone']]) {
  const context = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: name === 'desk' ? 'no-preference' : 'reduce', acceptDownloads: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  const over = async (label) => { const o = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (o > 0) errors.push(label + ' overflows by ' + o); };
  const shot = async (n) => { await page.waitForTimeout(1200); await page.screenshot({ path: `/tmp/ui/${name}-${n}.png`, fullPage: true }); };
  await page.goto('file:///tmp/ui/index.html');
  await page.fill('#address', '0x000000000000000000000000000000000000bEEF');
  await page.click('#go');
  await page.click('text=Try the missing data again');
  await page.waitForSelector('text=Top 10 holders');
  await page.click('text=Watch this token');
  await shot('check');
  await page.click('nav a[href="#/chart"]');
  await page.click('button:text-is("5m")');
  await page.click('button:text-is("Replay")');
  await shot('chart');
  if (await page.evaluate(() => document.querySelector('#chartpage canvas').width < 200)) errors.push('chart has no size');
  await page.click('nav a[href="#/position"]');
  await page.fill('#wallet', '0x000000000000000000000000000000000000bEEF');
  await page.click('text=Show my exit');
  if (/(^|\s)(false|null|undefined)(\s|$)/.test(await page.innerText('main'))) errors.push('stray value on report');
  await page.click('nav a[href="#/traders"]');
  await page.click('button:has-text("0x0000…0000")');
  await page.click('nav a[href="#/case"]');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('text=Save case file')]);
  await page.click('nav a[href="#/privacy"]');
  await page.click('#prove');
  await over('privacy');
  await page.click('nav a[href="#/home"]'); await over('home'); await shot('home');
  await page.goBack(); if (!page.url().endsWith('#/privacy')) errors.push('back button broke');
  await page.click('nav a[href="#/watch"]'); await page.click('#all'); await over('watch'); await shot('watch');
  await page.click('nav a[href="#/pools"]'); await page.click('#scan'); await over('pools'); await shot('pools');
  await page.click('nav a[href="#/records"]');
  if (/(false|null|undefined|NaN)/.test(await page.innerText('#gains'))) errors.push('stray value on empty records');
  for (const [side, qty, total] of [['buy', '100', '50'], ['sell', '40', '35']]) {
    await page.fill('[name=date]', '2026-12-01'); await page.fill('[name=token]', 'DEMO'); await page.selectOption('[name=side]', side);
    await page.fill('[name=qty]', qty); await page.fill('[name=total]', total); await page.click('text=Add trade');
  }
  await page.fill('#rate', '30'); await over('records'); await shot('records');
  console.log(name, 'file:', file.suggestedFilename(), 'injected img:', await page.locator('main img').count(), 'errors:', errors.join(' | ') || 'none');
  await context.close();
}
await browser.close();
