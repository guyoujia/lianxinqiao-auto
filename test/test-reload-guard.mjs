// 刷新安全闸：预算、间隔、风暴熔断
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function mk(seed) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>',
    { url: 'https://wlxy.nmgdj.gov.cn/course', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], showPanel: false, rate: 2, lockRate: true,
    autoNext: true, autoOpt: true, autoSelf: true, selfTarget: 50,
    killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
    stallTimeout: 30, maxMinutes: 0 }));
  if (seed) Object.keys(seed).forEach(k => w.sessionStorage.setItem(k, seed[k]));
  // 拦掉真正的刷新
  w.eval('window.__reloaded = 0; try { Object.defineProperty(window.location, "reload", { value: function(){ window.__reloaded++; }, configurable: true }); } catch(e) {}');
  w.eval(CODE);
  return w;
}

// 1) 正常情况允许刷新
const w1 = mk({ lxq_boots_v1: JSON.stringify([Date.now() - 30000]) });
const r1 = w1.eval('window.__LXQ__.safeReload.can().ok');
ok('正常情况允许刷新', r1 === true, 'ok=' + r1);

// 2) 60 秒内第二次刷新被拒
const w2 = mk({ lxq_boots_v1: JSON.stringify([Date.now() - 30000]) });
w2.eval("window.__LXQ__.safeReload.do('测试1')");
const r2 = w2.eval('window.__LXQ__.safeReload.can()');
ok('60 秒内第二次刷新被拒', r2.ok === false && /60 秒/.test(r2.why), JSON.stringify(r2));

// 3) 本小时 5 次后拒绝
const w3 = mk();
w3.sessionStorage.setItem('lxq_safe_reload_v1', JSON.stringify({ n: 5, t: Date.now(), last: Date.now() - 120000 }));
const r3 = w3.eval('window.__LXQ__.safeReload.can()');
ok('本小时 5 次后拒绝刷新', r3.ok === false && /5 次/.test(r3.why), JSON.stringify(r3));

// 4) 风暴熔断：60 秒内已有 4 次加载
const w4 = mk({ lxq_boots_v1: JSON.stringify(Array.from({length: 11}, (_, i) => Date.now() - i * 1000)) });
const storm = w4.eval('({ storm: window.__LXQ__.storming(), can: window.__LXQ__.safeReload.can() })');
ok('60 秒内 11 次加载触发熔断', storm.storm === true, JSON.stringify(storm.storm));
ok('熔断期间拒绝刷新', storm.can.ok === false && /熔断/.test(storm.can.why), JSON.stringify(storm.can));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
