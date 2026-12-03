// 回到清单后：自动展开面板 + 重新扫描 + 进入下一门未完成课程
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const card = (t, s) => `<div class="Card--card--AAA"><div class="Card--card_detail--C">
  <div class="Card--card_title--T">${t}</div>
  <div class="Card--card_subtitle--S">某某 · 2.5学时 ${s}</div></div></div>`;

const LIST_URL = 'https://wlxy.nmgdj.gov.cn/special/f393fe4d4d1c4585926cf7abcc9296e4';
const html = `<div style="display:flex"><div class="tab active">必修课(2)</div><div class="tab">选修课(1)</div></div>
<div class="list">
  ${card('推进国家安全体系和能力现代化', '已完成 100%')}
  ${card('学习贯彻习近平法治思想', '学习进度：15.98%')}
</div>`;

const dom = new JSDOM(`<!DOCTYPE html><html><head><title>学习中心</title></head><body>${html}</body></html>`,
  { url: LIST_URL, runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};

// 队列状态：学习区 = 当前清单页
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: LIST_URL, listUrl: LIST_URL }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: true }));
// 模拟“刚从课程页返回”
w.sessionStorage.setItem('lxq_return_v1', JSON.stringify({ t: Date.now(), why: '章节全部完成', from: '/detail/abc' }));

// 记录卡片点击
const clicks = [];
w.document.querySelectorAll('.Card--card--AAA').forEach((el, i) => el.addEventListener('click', () => clicks.push(i)));

w.eval(CODE);

// 统计“发起开课”的次数（多目标点击内部会有多次 click，不算重复开课）
const q = w.__LXQ__.queue;
let openCount = 0;
const origOpen = q.open.bind(q);
q.open = function (it) { openCount++; return origOpen(it); };

await wait(6500);   // 覆盖 1.5s 与 5s 两次续跑调度

ok('回清单后面板已自动展开', !!w.document.getElementById('lxq-panel-host'), '');
ok('回清单后自动扫描出课程', (w.__LXQ__.queue.load() || {}).items.length === 2,
  'items=' + ((w.__LXQ__.queue.load() || {}).items || []).length);
ok('自动点击的是第 2 张卡（未完成的那门）', clicks.length > 0 && clicks.every((i) => i === 1), 'clicks=' + JSON.stringify(clicks));
ok('只发起一次开课（冷却挡住二次续跑）', openCount === 1, 'openCount=' + openCount);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
