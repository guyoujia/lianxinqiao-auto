// 精品课程（网络自学）：解析列表、累计学时、建队列、目标判定
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const page1 = JSON.stringify({ data: [
  { id: 's1', name: '精品一', credit: '2', courseProgress: '100.00' },
  { id: 's2', name: '精品二', credit: '2.5', courseProgress: '0.00' },
  { id: 's3', name: '精品三', credit: '1', courseProgress: '100.00' }
]});

const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>',
  { url: 'https://wlxy.nmgdj.gov.cn/course', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  autoSelf: true, selfTarget: 50, selfMaxCourses: 60,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

w.__LXQ__.injectCapture('/api/v5/edu/course/get-courses-list', page1);
// 模拟平台学分面板
w.eval("(function(){ try { var S = __LXQ__.selfStats; } catch(e){} })()");
const q = w.__LXQ__.queue;

// 解析
const ss = w.eval('(function(){ return __LXQ__.apiList ? null : null; })()');
const stats = w.__LXQ__.selfStats();
ok('解析出 3 门精品课程', stats.total === 3, JSON.stringify(stats));
ok('已获学时 = 2 + 1 = 3', stats.earned === 3, 'earned=' + stats.earned);
ok('目标 50 学时未达成', stats.reached === false, '');

// 建队列
q.stage = 'self';
const st = q.buildFromSelf();
ok('队列含 3 门，其中 2 门已完成', st.items.length === 3 && st.items.filter(i => i.completed).length === 2,
  'items=' + st.items.length + ' done=' + st.items.filter(i => i.completed).length);
ok('下一门是未完成的精品二', q.next() && q.next().title === '精品二', q.next() && q.next().title);
ok('跳转地址为 /detail/<id>', q.next().href === 'https://wlxy.nmgdj.gov.cn/detail/s2', q.next().href);

// 全部完成后未达标 → 不标记完成
st.items.forEach(i => { i.completed = true; });
w.__LXQ__.injectCapture('/api/v5/edu/course/get-courses-list', JSON.stringify({ data: [
  { id: 's1', name: '精品一', credit: '2', courseProgress: '100' },
  { id: 's2', name: '精品二', credit: '2.5', courseProgress: '100' },
  { id: 's3', name: '精品三', credit: '1', courseProgress: '100' }
]}));
const s2 = w.__LXQ__.selfStats();
ok('全部学完但只有 5.5 学时 → 未达标', s2.earned === 5.5 && s2.reached === false, JSON.stringify(s2));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
