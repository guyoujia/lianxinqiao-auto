// A1：日志跨页面保留（同标签页刷新保留；别的标签页的副本丢弃）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function makeDom(seed) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>',
    { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: false, hosts: ['nmgdj.gov.cn'], showPanel: false, rate: 2, lockRate: true,
    autoNext: true, autoOpt: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0 }));
  if (seed) Object.keys(seed).forEach((k) => w.sessionStorage.setItem(k, seed[k]));
  w.eval(CODE);
  return w;
}

// 1) 第一次会话写入日志
const w1 = makeDom();
await wait(900);
const raw = w1.sessionStorage.getItem('lxq_log_v1');
ok('日志已写入 sessionStorage', !!raw, raw ? ('长度=' + raw.length) : 'null');
const payload = JSON.parse(raw || '{}');
ok('存储结构含 tab 与 entries', !!payload.tab && Array.isArray(payload.entries), JSON.stringify(Object.keys(payload)));
const tabId = payload.tab;

// 2) 同一标签页刷新（sessionStorage 保留）→ 恢复历史
const w2 = makeDom({ lxq_log_v1: raw, lxq_tab_v1: tabId });
await wait(900);
const logs2 = w2.__LXQ__.logs().map((x) => x.msg).join(' | ');
ok('同标签页刷新后日志被恢复', /已恢复本标签页历史/.test(logs2), logs2.slice(0, 40));
ok('恢复后仍能看到上一页的记录', /已注入/.test(logs2), '');

// 3) 另一个标签页（tab 标识不同）→ 丢弃继承的副本
const w3 = makeDom({ lxq_log_v1: raw, lxq_tab_v1: 'other-tab' });
await wait(900);
const logs3 = w3.__LXQ__.logs().map((x) => x.msg).join(' | ');
ok('别的标签页的副本被丢弃', !/已恢复本标签页历史/.test(logs3), logs3.slice(0, 40));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
