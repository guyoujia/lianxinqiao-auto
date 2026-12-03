// 进入课程时按进度路由：跳过已学完的章节，落到第一个未完成章节
// 场景取自实测：上=100%、中=100%、下=4.82%，页面默认停在上（已学完）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

// 标题故意不用「上/中/下」，验证不依赖文字
function item(title, pct, active) {
  return `<div class="$id--player_side_item--FpAjOJR ${active ? '$id--player_side_item_active--shwDrwJ' : ''}">
    <div class="$id--player_side_item_progress--SLFgFHi">
      <div class="ant-progress" role="progressbar"><div class="ant-progress-inner">
        <span class="ant-progress-text" title="${pct}%">${pct}%</span>
      </div></div>
    </div>
    <div class="$id--player_side_item_right--rozfjM9">
      <div class="$id--player_side_item_title--Jp26YwY">${title}</div>
      <div class="$id--player_side_item_bottom--cq50gTj"><span>${pct >= 100 ? '已学完' : '未学完'}</span></div>
    </div>
  </div>`;
}

function makeDom(itemsHtml, beforeEval) {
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
  Object.defineProperty(v, 'currentTime', { get: () => 34, set: () => {}, configurable: true });
  Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: false,
  }));
  if (beforeEval) beforeEval(w);
  w.eval(CODE);
  return w;
}

// ---------- 场景：前两节 100%，第三节 4.82%，默认停在第 1 节 ----------
const clicked = [];
const w = makeDom(
  item('第一讲 在法治轨道上深化改革', 100, true) +
  item('第二讲 做到改革和法治相统一', 100, false) +
  item('第三讲 法治体系的实践要求', 4.82, false),
  (win) => {
    win.document.querySelectorAll('[class*="player_side_item--"]').forEach((el, i) => {
      if (/_(title|right|bottom|progress|wrap|active)--/.test(String(el.className))) return;
      el.addEventListener('click', () => clicked.push(i));
    });
  }
);

await wait(5500);   // 满 100% 后 3 秒才切，这里等足够时间

const chs = w.__LXQ__.chapters();
ok('识别 3 个章节且不依赖标题文字', chs.length === 3, chs.map(c => c.percent + '%').join(','));
ok('当前章节判定为第 1 节（已学完）', chs[0].active === true && chs[0].done === true, '');
ok('第一个未完成章节是第 3 节', w.__LXQ__.queue && (function () {
  const pend = chs.filter(c => !c.done)[0];
  return pend && pend.percent === 4.82;
})(), '');
ok('已自动点击第 3 节（跳过重播）', clicked.length > 0, 'clicks=' + JSON.stringify(clicked));

// ---------- 场景：当前章节只学了一半 → 不跳转，继续播 ----------
const clicked2 = [];
const w2 = makeDom(
  item('第一讲 开头', 100, false) +
  item('第二讲 中间', 46.5, true) +
  item('第三讲 结尾', 0, false),
  (win) => {
    win.document.querySelectorAll('[class*="player_side_item--"]').forEach((el, i) => {
      if (/_(title|right|bottom|progress|wrap|active)--/.test(String(el.className))) return;
      el.addEventListener('click', () => clicked2.push(i));
    });
  }
);
await wait(1800);
ok('半途章节不触发跳转（原地续播）', clicked2.length === 0, 'clicks=' + JSON.stringify(clicked2));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
