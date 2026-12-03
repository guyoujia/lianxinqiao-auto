// 课程结束判定：全部章节学完 / 只剩最后一节未完成 → 必须回清单，不能重播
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
      <div class="$id--player_side_item_title--Jp26YwY">${title}</div>
      <div class="$id--player_side_item_bottom--cq50gTj"><span>${pct >= 100 ? '已学完' : '未学完'}</span></div>
    </div>
  </div>`;
}

function makeDom(itemsHtml, onReady) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <div class="$id--player_side_item_wrap--yscqCeP">${itemsHtml}</div>
    <video id="v" src="/x.mp4"></video>
  </body></html>`, { url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 80, top: 0, left: 0, right: 300, bottom: 80, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  const v = w.document.getElementById('v');
  Object.defineProperty(v, 'duration', { get: () => 1932, configurable: true });
  Object.defineProperty(v, 'currentTime', { get: () => 10, set: () => {}, configurable: true });
  Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
  // 队列状态：已锁定学习区 + 清单地址
  w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
    items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list',
  }));
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: false,
  }));
  if (onReady) onReady(w);
  w.eval(CODE);
  return w;
}

// ---------- 1. 三节全部 100%，停在最后一节 ----------
const w1 = makeDom(
  item('第一节', 100, false) + item('第二节', 100, false) + item('第三节', 100, true)
);
const q1 = w1.__LXQ__.queue;
let nav1 = [];
q1.hook = (u) => nav1.push(u);
w1.__LXQ__.next();
await wait(150);
ok('全部学完 → 返回清单，不在课程内重复播放',
  nav1.length === 1 && nav1[0] === 'http://wlxy.nmgdj.gov.cn/study/list', JSON.stringify(nav1));

// ---------- 2. 只剩当前这一节未完成（98%）----------
const w2 = makeDom(
  item('第一节', 100, false) + item('第二节', 100, false) + item('第三节', 98, true)
);
const clicks2 = [];
w2.document.querySelectorAll('[class*="player_side_item--"]').forEach((el) => {
  if (/_(title|right|bottom|progress|wrap|active)--/.test(String(el.className))) return;
  el.addEventListener('click', () => clicks2.push(String(el.className)));
});
const q2 = w2.__LXQ__.queue;
let nav2 = [];
q2.hook = (u) => nav2.push(u);
w2.__LXQ__.next();
await wait(150);
ok('最后一节未满 100% 也不点自己重播', clicks2.length === 0, 'clicks=' + clicks2.length);
ok('同样按本课结束处理，返回清单', nav2.length === 1 && nav2[0].indexOf('/study/list') !== -1, JSON.stringify(nav2));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
