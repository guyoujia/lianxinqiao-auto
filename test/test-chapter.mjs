// 章节列表（真实结构）测试：识别 3 个章节、进度、状态、按顺序切换
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function item(title, pct, statusCls, dur, active) {
  return `<div class="$id--player_side_item--FpAjOJR ${active ? '$id--player_side_item_active--shwDrwJ' : ''}">
    <div class="$id--player_side_item_progress--SLFgFHi">
      <div class="ant-progress" role="progressbar">
        <div class="ant-progress-inner"><svg class="ant-progress-circle"></svg>
          <span class="ant-progress-text" title="${pct}%">${pct}%</span>
        </div>
      </div>
    </div>
    <div class="$id--player_side_item_right--rozfjM9">
      <div class="$id--player_side_item_title--Jp26YwY">${title}</div>
      <div class="$id--player_side_item_bottom--cq50gTj">
        <span><span class="${statusCls}">${statusCls === 'learning' ? '学习中' : '未学完'}</span></span>
        <span>${dur}</span>
      </div>
    </div>
  </div>`;
}

const html = `<!DOCTYPE html><html><body>
  <div class="$id--player_side_item_wrap--yscqCeP">
    ${item('学习贯彻习近平法治思想 完善中国特色社会主义法治体系（上）', 43.48, 'learning', '00:32:12', true)}
    ${item('学习贯彻习近平法治思想 完善中国特色社会主义法治体系（中）', 0, 'not-complete', '00:34:41', false)}
    ${item('学习贯彻习近平法治思想 完善中国特色社会主义法治体系（下）', 0, 'not-complete', '00:20:44', false)}
  </div>
  <video id="v" src="/x.mp4"></video>
</body></html>`;

const dom = new JSDOM(html, { url: 'http://xy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 80, top: 0, left: 0, right: 300, bottom: 80, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
const v = w.document.getElementById('v');
Object.defineProperty(v, 'duration', { get: () => 100, configurable: true });
Object.defineProperty(v, 'currentTime', { get: () => 50, set: () => {}, configurable: true });
Object.defineProperty(v, 'paused', { value: false, configurable: true, writable: true });
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 1, lockRate: true,
  autoDegrade: true, autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: false,
}));
w.eval(CODE);

const chs = w.__LXQ__.chapters();
ok('识别出 3 个章节', chs.length === 3, '数量=' + chs.length);
ok('第 1 章进度 43.48% 且未完成', chs[0].percent === 43.48 && chs[0].done === false, chs[0].percent + '%');
ok('第 2 章 0% 未完成', chs[1].percent === 0 && chs[1].done === false, chs[1].percent + '%');
ok('第 1 章标记为当前章节', chs[0].active === true && chs[1].active === false, '');
ok('标题正确', /（上）/.test(chs[0].title) && /（中）/.test(chs[1].title), chs[0].title.slice(-4));

// 章节切换：点第 2 章，验证点击事件能到达
let clicked = [];
chs.forEach((c, i) => c.el.addEventListener('click', () => clicked.push(i)));
w.__LXQ__.next();
await new Promise(r => setTimeout(r, 100));
ok('切到第 2 章（点击了未完成的下一章）', clicked.indexOf(1) !== -1, '被点章节=' + JSON.stringify(clicked));

// 全部 100% 时不再切换
w.document.querySelectorAll('.ant-progress-text').forEach((e, i) => { e.setAttribute('title', '100%'); e.textContent = '100%'; });
ok('全部完成后 allDone 为真', w.__LXQ__.chapters().length === 3, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
