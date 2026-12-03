// 虚拟滚动：某次扫描只挂载部分卡片时，必须保留历史课程，不能丢
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const card = (t, st) => `<div class="Card--card--A"><div class="Card--card_detail--C">
  <div class="Card--card_title--T">${t}</div>
  <div class="Card--card_subtitle--S">某人 · 2.5学时 ${st}</div></div></div>`;

const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div style="display:flex"><div class="tab active">必修课(4)</div><div class="tab">选修课(1)</div></div>
  <div class="list" id="list">
    ${card('课程甲', '未开始')}${card('课程乙', '未开始')}${card('课程丙', '未开始')}${card('课程丁', '未开始')}
  </div></body></html>`,
  { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({ items: [], area: 'http://wlxy.nmgdj.gov.cn/special/abc', listUrl: 'http://wlxy.nmgdj.gov.cn/special/abc' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

const q = w.__LXQ__.queue;
const st1 = q.build(true);
ok('首次扫描识别 4 门', st1.items.length === 4, 'items=' + st1.items.length);

// 模拟虚拟滚动：DOM 里只剩最后 2 张
w.document.getElementById('list').innerHTML = card('课程丙', '未开始') + card('课程丁', '未开始');
const st2 = q.build(true);
ok('虚拟滚动后仍保留 4 门（不丢历史）', st2.items.length === 4, 'items=' + st2.items.length);
ok('保留了未挂载的课程甲', st2.items.some((i) => i.title === '课程甲'), st2.items.map((i) => i.title).join(','));
ok('顺序仍按原序（甲、乙、丙、丁）',
  st2.items.map((i) => i.title).join(',') === '课程甲,课程乙,课程丙,课程丁',
  st2.items.map((i) => i.title).join(','));

// 已完成的课程不应被"补回"
w.document.getElementById('list').innerHTML = card('课程丁', '未开始');
q.load();
const st3 = q.build(true);
ok('已完成的不会重复堆叠', st3.items.filter((i) => i.title === '课程甲').length === 1, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
