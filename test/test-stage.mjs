// A5：必修/选修双阶段 + 全部完成收尾
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const card = (t, s) => `<div class="Card--card--A"><div class="Card--card_detail--C">
  <div class="Card--card_title--T">${t}</div>
  <div class="Card--card_subtitle--S">某人 · 2.5学时 ${s}</div></div></div>`;

function makeDom(hoursText, cfgOver, tabCounts) {
  const html = `
   <div class="hours">${hoursText}</div>
   <div style="display:flex">
     <div class="tab active">必修课(${tabCounts[0]})</div>
     <div class="tab">选修课(${tabCounts[1]})</div>
   </div>
   <div class="list">
     ${card('必修一', '已完成 100%')}
     ${card('必修二', '已完成 100%')}
   </div>`;
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`,
    { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  const base = { enabled: true, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true,
    killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
    stallTimeout: 30, maxMinutes: 0, showPanel: false, autoOpt: true };
  w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({ items: [], area: 'http://wlxy.nmgdj.gov.cn/special/abc', listUrl: 'http://wlxy.nmgdj.gov.cn/special/abc' }));
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(Object.assign(base, cfgOver || {})));
  w.eval(CODE);
  return w;
}

// 1) 必修全完成 + 学时未达标 + 自动开关开 → 转选修
const w1 = makeDom('已获得：10/44.5学时 总进度：22%', {}, [2, 1]);
const q1 = w1.__LXQ__.queue;
q1.build(true); q1.navAt = 0; q1.listAt = 0;
q1.step();
await wait(100);
ok('必修全完成且未达标 → 自动转选修', q1.stage === 'opt', 'stage=' + q1.stage);

// 2) 关掉自动开关 → 停在必修
const w2 = makeDom('已获得：10/44.5学时 总进度：22%', { autoOpt: false }, [2, 1]);
const q2 = w2.__LXQ__.queue;
q2.build(true); q2.navAt = 0; q2.listAt = 0;
q2.step();
await wait(100);
ok('关闭开关后停在必修', q2.stage === 'req', 'stage=' + q2.stage);

// 3) 学时达标 → 全部学完并输出提示
const w3 = makeDom('已获得：44.5/44.5学时 总进度：100%', {}, [2, 1]);
const q3 = w3.__LXQ__.queue;
q3.build(true); q3.navAt = 0; q3.listAt = 0;
q3.step();
await wait(100);
const logs3 = w3.__LXQ__.logs().map(x => x.msg).join(' | ');
ok('学时达标 → 标记全部学完', q3.allDone === true, 'allDone=' + q3.allDone);
ok('日志输出“所有课程已学完”', /所有课程已学完/.test(logs3), logs3.slice(0, 60));

// 4) allDone 之后不再动作
let opened = 0;
const origOpen = q3.open.bind(q3);
q3.open = function (it) { opened++; return origOpen(it); };
q3.step(); q3.step();
await wait(100);
ok('全部学完后续调用不再开课', opened === 0, 'openCount=' + opened);

// 5) 手动切换阶段
const w4 = makeDom('已获得：10/44.5学时', {}, [2, 1]);
const q4 = w4.__LXQ__.queue;
q4.enterStage('opt');
ok('手动切换到选修', q4.stage === 'opt', 'stage=' + q4.stage);
q4.enterStage('req');
ok('手动切回必修', q4.stage === 'req', 'stage=' + q4.stage);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
