// 片尾兜底：同一 video 元素复用、播放器不派发 ended 时，仍要推进/返回清单
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

let tval = 100;
const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div class="$id--player_side_item_wrap--yscqCeP">
    <div class="$id--player_side_item--A"><div class="ant-progress"><span class="ant-progress-text" title="100%">100%</span></div>
      <div class="$id--player_side_item_title--T">第一讲</div></div>
    <div class="$id--player_side_item--A $id--player_side_item_active--B"><div class="ant-progress"><span class="ant-progress-text" title="0%">0%</span></div>
      <div class="$id--player_side_item_title--T">第二讲</div></div>
  </div>
  <video id="v" src="/x.mp4"></video></body></html>`,
  { url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 80, top: 0, left: 0, right: 300, bottom: 80, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
const v = w.document.getElementById('v');
Object.defineProperty(v, 'duration', { get: () => 600, configurable: true });
Object.defineProperty(v, 'currentTime', { get: () => tval, set: (x) => { tval = x; }, configurable: true });
Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);
const q = w.__LXQ__.queue;
const navs = [];
q.hook = (u) => navs.push(u);
const clicks = [];
w.document.querySelectorAll('[class*="player_side_item--"]').forEach((el) => {
  if (/_(title|right|bottom|progress|wrap|active)--/.test(String(el.className))) return;
  el.addEventListener('click', () => clicks.push(String(el.className)));
});

await wait(1200);
// 模拟：第 2 讲播到片尾并停住，播放器不派发 ended
tval = 599.5;
await wait(5000);

ok('停在片尾时会主动推进（点击章节或返回清单）', clicks.length > 0 || navs.length > 0,
  'clicks=' + clicks.length + ' navs=' + navs.length);

// 再模拟：所有章节 100%，仍停在片尾 → 必须返回清单
await wait(1000);
w.document.querySelectorAll('.ant-progress-text').forEach((e) => { e.setAttribute('title', '100%'); e.textContent = '100%'; });
tval = 599.9;
await wait(9000);
ok('全部完成后返回清单', navs.some((u) => String(u).indexOf('/study/list') !== -1), JSON.stringify(navs.slice(0, 2)));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
