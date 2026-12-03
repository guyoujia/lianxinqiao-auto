// 面板自愈：页面把宿主节点删掉后，能自动重建
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"><h1>课程页</h1></div></body></html>', {
  url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true,
});
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 80, top: 0, left: 0, right: 240, bottom: 80, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
}));
w.eval(CODE);
await wait(1200);

ok('初始挂载成功', !!w.document.getElementById('lxq-panel-host'), '');
const st1 = w.__LXQ__.panelState();
ok('panelState 报告已挂载且存活', st1.mounted === true && st1.alive === true, JSON.stringify(st1));

// 模拟页面重新渲染：把宿主节点删掉
const host = w.document.getElementById('lxq-panel-host');
host.parentNode.removeChild(host);
ok('节点已被移除', !w.document.getElementById('lxq-panel-host'), '');
ok('此时存活判定为假', w.__LXQ__.panelState().alive === false, JSON.stringify(w.__LXQ__.panelState()));

// 触发自愈
w.__LXQ__.queue; // 无操作
await w.evaluate ? null : null;
w.eval('window.__LXQ__ && window.__LXQ__.panel()');   // panel() 也会走自愈后的重建
await wait(200);
ok('删除后可重新挂载', !!w.document.getElementById('lxq-panel-host'), '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
