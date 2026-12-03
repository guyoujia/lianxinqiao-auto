// 面板关闭语义：× 只隐藏本次会话；?lxq=0 才永久隐藏
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function mk(url) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>',
    { url, runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 40, top: 0, left: 0, right: 240, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: false, hosts: ['nmgdj.gov.cn'], showPanel: true, rate: 2, lockRate: true,
    autoNext: true, autoOpt: true, autoSelf: true, selfTarget: 50,
    killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
    stallTimeout: 30, maxMinutes: 0 }));
  w.eval(CODE);
  return w;
}

// 1) 点面板 × → 只隐藏本次会话
const w1 = mk('https://wlxy.nmgdj.gov.cn/course');
await wait(600);
const host = w1.document.getElementById('lxq-panel-host');
const sr = host && host.shadowRoot;
const btn = sr && sr.querySelector('#btnClose');
if (btn) btn.click();
await wait(200);
const closedList = JSON.parse(w1.localStorage.getItem('lxq_auto_closed_hosts_v1') || '[]');
const hidden = JSON.parse(w1.sessionStorage.getItem('lxq_panel_hidden_v1') || 'null');
ok('点 × 不写永久黑名单', closedList.length === 0, JSON.stringify(closedList));
ok('点 × 写入会话隐藏标记', !!hidden && hidden.host === 'wlxy.nmgdj.gov.cn', JSON.stringify(hidden));
ok('点 × 后面板卸载', w1.document.querySelectorAll('[id^="lxq-panel-host"]').length === 0, '');

// 2) ?lxq=0 → 永久隐藏
const w2 = mk('https://wlxy.nmgdj.gov.cn/course?lxq=0');
await wait(600);
const closed2 = JSON.parse(w2.localStorage.getItem('lxq_auto_closed_hosts_v1') || '[]');
ok('?lxq=0 写入永久黑名单', closed2.indexOf('wlxy.nmgdj.gov.cn') !== -1, JSON.stringify(closed2));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
