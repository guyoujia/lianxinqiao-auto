// 虚拟滚动逐屏收集：模拟“只挂载当前窗口卡片”，走一遍后应收集到全部
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const TITLES = ['课程一','课程二','课程三','课程四','课程五','课程六'];
const card = (t) => `<div class="Card--card--A"><div class="Card--card_detail--C">
  <div class="Card--card_title--T">${t}</div>
  <div class="Card--card_subtitle--S">某人 · 2.5学时 未开始</div></div></div>`;

const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div style="display:flex"><div class="tab active">必修课(6)</div><div class="tab">选修课(1)</div></div>
  <div id="scroller" style="height:300px;overflow-y:auto"><div id="win"></div></div>
</body></html>`, { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 100, top: 0, left: 0, right: 300, bottom: 100, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};

// 关键：模拟虚拟列表——只挂载“窗口”内的 2 张卡
const sc = w.document.getElementById('scroller');
const win = w.document.getElementById('win');
let pos = 0;
function render() {
  const size = 2;
  const start = Math.min(Math.floor(pos / 200) * 2, TITLES.length - size);
  win.innerHTML = TITLES.slice(start, start + size).map(card).join('');
}
Object.defineProperty(sc, 'scrollHeight', { get: () => 700, configurable: true });
Object.defineProperty(sc, 'clientHeight', { get: () => 300, configurable: true });
Object.defineProperty(sc, 'scrollTop', {
  get: () => pos,
  set: (v) => { pos = Math.max(0, Math.min(400, Number(v) || 0)); render(); },
  configurable: true,
});
render();

w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({ items: [], area: 'http://wlxy.nmgdj.gov.cn/special/abc', listUrl: 'http://wlxy.nmgdj.gov.cn/special/abc' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

const q = w.__LXQ__.queue;
q.hook = () => {};           // 不真的跳转
q.build(true);
ok('首屏只能识别 2 门', (q.load() || {}).items.length === 2, 'items=' + (q.load() || {}).items.length);

// 手动驱动收集：反复调用 step（等价于引擎每拍驱动）
for (let i = 0; i < 10; i++) {
  q.navAt = 0; q.listAt = 0;
  q.expend = 0;
  q.step();
  await wait(900);          // 给“等这一屏渲染”留时间
}
const items = (q.load() || {}).items || [];
ok('逐屏收集后拿到全部 6 门', items.length === 6, 'items=' + items.length + ' → ' + items.map(i => i.title).join(','));
ok('收集结束后没有残留收集状态', q.harvest === null, 'harvest=' + JSON.stringify(q.harvest));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
