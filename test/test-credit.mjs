// 学时看板：字段映射、优先用接口 rate、失败保留旧值、折叠状态
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function mk(seed) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>',
    { url: 'https://wlxy.nmgdj.gov.cn/course', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 40, top: 0, left: 0, right: 240, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: false, hosts: ['nmgdj.gov.cn'], showPanel: true, rate: 2, lockRate: true,
    autoNext: true, autoOpt: true, autoSelf: true, selfTarget: 50,
    killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
    stallTimeout: 30, maxMinutes: 0 }));
  if (seed) Object.keys(seed).forEach(k => w.sessionStorage.setItem(k, seed[k]));
  w.eval(CODE);
  return w;
}

const RAW = {
  data: {
    classCredit: { requiredCredit: '90', completeCredit: '68.5', rate: '76.11' },
    courseCredit: { requiredCredit: '50', completeCredit: '42', rate: '84' }
  }
};

const w = mk();
await wait(500);
const okApply = w.eval(`(function(){ return window.__LXQ__.credit.apply(${JSON.stringify(RAW)}); })()`);
ok('接口数据可映射', okApply === true, String(okApply));

const data = w.eval('window.__LXQ__.credit.load()');
ok('集中培训 68.5/90', data.ji.done === 68.5 && data.ji.total === 90, JSON.stringify(data.ji));
ok('网络自学 42/50', data.zi.done === 42 && data.zi.total === 50, JSON.stringify(data.zi));
ok('百分比优先用接口 rate', data.ji.rate === 76.11 && data.zi.rate === 84, JSON.stringify({ ji: data.ji.rate, zi: data.zi.rate }));

// 界面渲染
await wait(300);
const host = w.document.getElementById('lxq-panel-host');
const sr = host && host.shadowRoot;
const brief = sr && sr.querySelector('#credBrief');
ok('折叠行显示两个百分比', !!brief && /集中培训 76\.1%/.test(brief.textContent) && /网络自学 84\.0%/.test(brief.textContent),
  brief ? brief.textContent : 'no');
const jiNum = sr && sr.querySelector('#credJiNum');
ok('展开行显示真实学时', !!jiNum && /68\.5 \/ 90/.test(jiNum.textContent), jiNum ? jiNum.textContent : 'no');

// 折叠状态持久化
const hd = sr && sr.querySelector('#credHd');
if (hd) hd.click();
await wait(100);
ok('点击可展开并记住状态', w.localStorage.getItem('lxq_credit_open_v1') === '1', String(w.localStorage.getItem('lxq_credit_open_v1')));

// 取数失败：保留旧值
const before = w.eval('window.__LXQ__.credit.load().zi.done');
const bad = w.eval(`(function(){ return window.__LXQ__.credit.apply({ code: 500, message: 'err' }); })()`);
ok('失败时不覆盖旧值', bad === false && w.eval('window.__LXQ__.credit.load().zi.done') === before, 'bad=' + bad);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
