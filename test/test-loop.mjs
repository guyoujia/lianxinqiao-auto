// 播放器自动循环检测 + 面板被移除后的自愈
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

// 可控的 currentTime
let tval = 1900;
const dom = new JSDOM(`<!DOCTYPE html><html><body><video id="v" src="/x.mp4"></video></body></html>`, {
  url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true,
});
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 200, top: 0, left: 0, right: 300, bottom: 200, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
const v = w.document.getElementById('v');
Object.defineProperty(v, 'duration', { get: () => 1932, configurable: true });
Object.defineProperty(v, 'currentTime', { get: () => tval, set: (x) => { tval = x; }, configurable: true });
Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
Object.defineProperty(v, 'ended', { value: false, configurable: true, writable: true });

w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list',
}));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: true,
}));
w.eval(CODE);
const q = w.__LXQ__.queue;
const navs = [];
q.hook = (u) => navs.push(u);

await wait(1200);
ok('面板初始已挂载', !!w.document.getElementById('lxq-panel-host'), '');

// 模拟播放器自动循环两次（位置从片尾跳回开头）
for (let i = 0; i < 3; i++) {
  tval = 1900; await wait(1100);
  tval = 3;    await wait(1100);
}
ok('检测到循环并返回清单', navs.length >= 1 && String(navs[0]).indexOf('/study/list') !== -1, JSON.stringify(navs.slice(0, 2)));

// 面板被移除后自动重建
const host = w.document.getElementById('lxq-panel-host');
if (host) host.parentNode.removeChild(host);
await wait(2200);
ok('面板被移除后自动重建', !!w.document.getElementById('lxq-panel-host'), '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
