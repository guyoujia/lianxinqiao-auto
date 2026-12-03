// 进度满即切：章节进度先于片尾到 100% 时，立即切到下一个未完成章节；
// 单章节课程则直接回清单（不等播放结束）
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

function makeDom(itemsHtml, onReady) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div class="$id--player_side_item_wrap--yscqCeP">${itemsHtml}</div>
    <video id="v" src="/x.mp4"></video></body></html>`,
    { url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 80, top: 0, left: 0, right: 300, bottom: 80, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  const v = w.document.getElementById('v');
  Object.defineProperty(v, 'duration', { get: () => 4300, configurable: true });
  Object.defineProperty(v, 'currentTime', { get: () => 100, set: () => {}, configurable: true });  // 远未到片尾
  Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
  w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
    items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list' }));
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: false }));
  if (onReady) onReady(w);
  w.eval(CODE);
  return w;
}

// ---- 场景 1：当前章节 100%，还有一节未完成，视频离片尾很远 ----
const clicks = [];
const w1 = makeDom(
  item('第一讲', 100, true) + item('第二讲', 12.5, false),
  (win) => {
    win.document.querySelectorAll('[class*="player_side_item--"]').forEach((el) => {
      if (/_(title|right|bottom|progress|wrap|active)--/.test(String(el.className))) return;
      el.addEventListener('click', () => clicks.push(String(el.className)));
    });
  }
);
await wait(1500);
ok('满 100% 后不立刻切（约 3 秒延迟）', clicks.length === 0, '1.5 秒时 clicks=' + clicks.length);
await wait(3000);
ok('延迟 3 秒后切换下一节', clicks.length === 1, '4.5 秒时 clicks=' + clicks.length);

// ---- 场景 2：单章节课程（课程章节 0/1），进度满了 → 回清单 ----
const w2 = makeDom(item('唯一一讲', 100, true));
const q2 = w2.__LXQ__.queue;
const navs2 = [];
q2.hook = (u) => navs2.push(u);
await wait(7000);
ok('单章节课程进度满 → 返回清单', navs2.some((u) => String(u).indexOf('/study/list') !== -1), JSON.stringify(navs2.slice(0, 2)));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
