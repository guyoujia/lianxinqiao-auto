// A6：单标签页互斥（不接管、按钮置灰、日志提示）+ 手动解锁
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function makeDom(owner) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div>清单</div></body></html>',
    { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 40, top: 0, left: 0, right: 240, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
    killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
    stallTimeout: 30, maxMinutes: 0, showPanel: true }));
  if (owner) w.localStorage.setItem('lxq_owner_v1', JSON.stringify(owner));
  w.eval(CODE);
  return w;
}

// 1) 另一个标签页正在运行 → 本页被占用
const w1 = makeDom({ tab: 'other1', t: Date.now() });
await wait(900);
const logs1 = w1.__LXQ__.logs().map(x => x.msg).join(' | ');
ok('检测到被占用', w1.__LXQ__.singleTab.occupied() === true, '');
ok('日志提示已有一个学习页面在运行', /另一个学习页面正在运行脚本/.test(logs1), logs1.slice(0, 50));

const host = w1.document.getElementById('lxq-panel-host');
const btn = host && host.shadowRoot ? host.shadowRoot.querySelector('#btnHost') : null;
ok('开始学习按钮置灰不可点', !!btn && btn.style.pointerEvents === 'none' && btn.style.opacity === '0.45',
  btn ? ('pe=' + btn.style.pointerEvents + ' op=' + btn.style.opacity) : 'no-btn');

// 2) 解锁后不再占用
ok('软释放不会清掉别人的锁', (function () { w1.__LXQ__.singleTab.release(); return w1.__LXQ__.singleTab.occupied() === true; })(), '');
w1.__LXQ__.unlock();
ok('强制解锁后不再占用', w1.__LXQ__.singleTab.occupied() === false, '');

// 3) 过期的占用记录不算占用
const w2 = makeDom({ tab: 'stale', t: Date.now() - 60000 });
await wait(600);
ok('过期占用记录不算占用（>15 秒）', w2.__LXQ__.singleTab.occupied() === false, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
