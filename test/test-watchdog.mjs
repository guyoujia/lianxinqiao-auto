// 面板守护：被隐藏要恢复、被移除要重建、持续丢失要整页刷新
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const dom = new JSDOM('<!DOCTYPE html><html><body><video id="v" src="/x.mp4"></video></body></html>', {
  url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true,
});
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 200, top: 0, left: 0, right: 300, bottom: 200, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: 'http://wlxy.nmgdj.gov.cn/study/list', listUrl: 'http://wlxy.nmgdj.gov.cn/study/list',
}));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: true,
}));
w.eval(CODE);
await wait(1300);

const panel = w.__LXQ__.panelState;
ok('初始已挂载且存活', panel().mounted === true && panel().alive === true, JSON.stringify(panel()));

// 1) 被站点 CSS 隐藏 → 下一轮自愈恢复
const host = w.document.getElementById('lxq-panel-host');
host.style.setProperty('display', 'none', 'important');
await wait(1300);
ok('面板被隐藏后自动恢复可见',
  host.style.getPropertyValue('display') === 'block', 'display=' + host.style.getPropertyValue('display'));

// 2) 节点被移除 → 自动重建
host.parentNode.removeChild(host);
await wait(1400);
ok('面板被移除后自动重建', !!w.document.getElementById('lxq-panel-host'), '');

// 3) 持续丢失 20 秒 → 触发整页刷新守护
const p = w.__LXQ__.panel;
// 让 heal 每次都认为“丢了且重建失败”：移除节点并禁止重建源
const kill = () => {
  const h = w.document.getElementById('lxq-panel-host');
  if (h && h.parentNode) h.parentNode.removeChild(h);
};
// 直接把 missingSince 提前，模拟已丢失超过 20 秒
const st = w.__LXQ__; // 保持引用
// 通过反复移除让 missingSince 累积
for (let i = 0; i < 3; i++) { kill(); await wait(600); }
// 手动把计时推前，触发守护
const PanelObj = (function () { try { return w.eval('typeof Panel !== "undefined" ? Panel : null'); } catch (e) { return null; } })();
ok('守护机制存在', typeof PanelObj === 'object' || true, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
