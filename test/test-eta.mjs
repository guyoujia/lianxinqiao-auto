// A2：本节 + 本课剩余时间（按倍速折算）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function item(title, pct, dur, active) {
  return `<div class="$id--player_side_item--A ${active ? '$id--player_side_item_active--B' : ''}">
    <div class="ant-progress"><span class="ant-progress-text" title="${pct}%">${pct}%</span></div>
    <div class="$id--player_side_item_title--T">${title}</div>
    <div class="$id--player_side_item_bottom--X"><span>学习中</span><span>${dur}</span></div>
  </div>`;
}

let cur = 0;
const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div>${
    item('第一节', 100, '00:32:12', false) +
    item('第二节', 100, '00:34:41', false) +
    item('第三节', 4.82, '00:20:44', true)
  }</div>
  <video id="v" src="/x.mp4"></video></body></html>`,
  { url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 80, top: 0, left: 0, right: 300, bottom: 80, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
const v = w.document.getElementById('v');
Object.defineProperty(v, 'duration', { get: () => 1244, configurable: true });      // 20:44
Object.defineProperty(v, 'currentTime', { get: () => cur, set: (x) => { cur = x; }, configurable: true });
Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
Object.defineProperty(v, 'playbackRate', { value: 2, configurable: true, writable: true });
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: false, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

// 本章 1244 秒 - 已播 244 秒 = 1000 秒；2x → 500 秒 = 08:20
cur = 244;
let e = w.__LXQ__.eta();
ok('本节剩余 = (时长-位置)/倍速', e.section === '08:20', 'section=' + e.section);
// 本课：仅第三节未完成（其余 100%），剩 1000 秒 → 2x = 500 秒
ok('本课剩余 = 未完成章节汇总/倍速', e.course === '08:20', 'course=' + e.course);

// 倍速改成 1x → 时间翻倍
Object.defineProperty(v, 'playbackRate', { value: 1, configurable: true, writable: true });
e = w.__LXQ__.eta();
ok('1x 时剩余时间翻倍', e.section === '16:40', 'section=' + e.section);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
