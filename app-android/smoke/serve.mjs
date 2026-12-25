/* 试跑时顶替官网：把本分支的 site/ 当成 https://wenchao.foyue.org 供模拟器里的旧应用取用。
   用法：node serve.mjs <证书> <私钥> [路径=文件 …]，后面的用来换掉个别文件（如临时签名的安装包）。 */
import https from 'node:https';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
const site = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../site');
const [cert, key, ...swap] = process.argv.slice(2);
const swaps = Object.fromEntries(swap.map((s) => s.split('=')));
https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (req, res) => {
  const p = path.normalize(decodeURIComponent(new URL(req.url, 'https://x').pathname));
  const f = swaps[p] || path.join(site, p);
  const ok = existsSync(f) && statSync(f).isFile();
  console.log(ok ? 200 : 404, req.url);
  if (!ok) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Length': statSync(f).size });
  createReadStream(f).pipe(res);
}).listen(443, () => console.log('ready'));
