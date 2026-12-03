// 必修学完后，回清单续跑路径也必须能自动转选修（真机踩过的坑）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const courseArr = [
  { id: 'r1', courseId: 'c1', name: '必修一', isRequired: true, myCourseProgress: 100, credit: 2, teachers: [{ name: '甲' }] },
  { id: 'r2', courseId: 'c2', name: '必修二', isRequired: true, myCourseProgress: 100, credit: 2, teachers: [{ name: '乙' }] },
  { id: 'o1', courseId: 'c3', name: '选修一', isRequired: false, myCourseProgress: 0, credit: 1.5, teachers: [{ name: '丙' }] }
];
const resp = JSON.stringify({ data: { id: 'f393', courseList: [{ name: '一单元', courseArr }] } });

const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div>已获得：10/44.5学时 总进度：22%</div>
  <div style="display:flex">
    <div class="InlineTab--inline_tab_item--A InlineTab--inline_tab_item_active-x">必修课(2)</div>
    <div class="InlineTab--inline_tab_item--A">选修课(1)</div>
  </div></body></html>`, { url: 'https://wlxy.nmgdj.gov.cn/special/f393', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

w.__LXQ__.injectCapture('/api/v5/edu/classes-v2/get-online-class-detail', resp);
const q = w.__LXQ__.queue;
q.setArea();
q.buildFromApi();

// 场景 1：resumeOnList（回清单续跑）在必修全满时应转选修，而不是 finish()
q.resumeOnList(1);
await wait(200);
ok('回清单续跑路径能转选修', q.stage === 'opt', 'stage=' + q.stage);

// 场景 2：关掉开关时不转，保持 req
const w2 = new JSDOM(`<!DOCTYPE html><html><body>
  <div>已获得：10/44.5学时</div>
  <div><div class="InlineTab--inline_tab_item--A InlineTab--inline_tab_item_active-x">必修课(2)</div>
  <div class="InlineTab--inline_tab_item--A">选修课(1)</div></div></body></html>`,
  { url: 'https://wlxy.nmgdj.gov.cn/special/f393', runScripts: 'dangerously', pretendToBeVisual: true });
const ww = w2.window;
ww.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
ww.HTMLMediaElement.prototype.play = () => Promise.resolve();
ww.HTMLMediaElement.prototype.pause = () => {};
ww.HTMLMediaElement.prototype.load = () => {};
ww.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: false,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
ww.eval(CODE);
ww.__LXQ__.injectCapture('/api/v5/edu/classes-v2/get-online-class-detail', resp);
const q2 = ww.__LXQ__.queue;
q2.setArea();
q2.buildFromApi();
q2.resumeOnList(1);
await wait(200);
ok('开关关闭时保持必修阶段', q2.stage === 'req', 'stage=' + q2.stage);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
