// 面板从未挂载成功时，heal 必须补挂；章节全完成必须主动回清单
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function item(title, pct, active) {
  return `<div class="$id--player_side_item--FpAjOJR ${active ? '$id--player_side_item_active--shwDrwJ' : ''}">
    <div class="$id--player_side_item_progress--SLFgFHi"><div class="ant-progress">
      <span class="ant-progress-text" title="${pct}%">${pct}%</span></div></div>
    <div class="$id--player_side_item_right--rozfjM9">
      <div class="$id--player_side_item_title--Jp26YwY">${title}</div></div></div>`;
}

const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div class="$id--player_side_item_wrap--yscqCeP">
    ${item('第一讲', 100, false)}${item('第二讲', 100, true)}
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
Object.defineProperty(v, 'currentTime', { get: () => 300, set: () => {}, configurable: true });
Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: true }));
w.eval(CODE);
const q = w.__LXQ__.queue;
const navs = [];
q.hook = (u) => navs.push(u);

await wait(1200);
ok('初始面板已挂载', !!w.document.getElementById('lxq-panel-host'), '');

// 模拟“从未挂载成功”：删掉节点并把状态标记为未挂载
const host = w.document.getElementById('lxq-panel-host');
host.parentNode.removeChild(host);
// 直接通过接口强制进入未挂载状态
w.eval('window.__lxqForceUnmount && window.__lxqForceUnmount()');
await wait(2500);
ok('节点被删后仍能恢复（补挂或重建）', !!w.document.getElementById('lxq-panel-host'), '');

// 章节全部 100% → 把巡检计数器推到阈值前，等下一拍触发回清单
w.__LXQ__.engine.allDoneChecks = 5;
await wait(2500);
ok('章节全部完成后主动回清单', navs.length >= 1, JSON.stringify(navs.slice(0, 2)));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
