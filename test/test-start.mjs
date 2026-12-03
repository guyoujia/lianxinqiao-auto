// 一键启动：点主按钮 → 启用 + 锁学习区 + 自动扫清单
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const card = (t, s) => `<div class="Card--card--AAA"><div class="Card--card_detail--CCC">
  <div class="Card--card_title--DDD">${t}</div>
  <div class="Card--card_subtitle--EEE">某某 · 2.5学时 ${s}</div></div></div>`;

const html = `
<div style="display:flex"><div class="tab active">必修课(2)</div><div class="tab">选修课(1)</div></div>
<div class="list">
  ${card('推进国家安全体系和能力现代化', '已完成')}
  ${card('学习贯彻习近平法治思想', '学习进度：15.98%')}
</div>`;

const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
  url: 'http://wlxy.nmgdj.gov.cn/study/list', runScripts: 'dangerously', pretendToBeVisual: true,
});
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
}));
w.eval(CODE);
await wait(1400);

const host = w.document.getElementById('lxq-panel-host');
ok('面板已挂载', !!host, '');
const sr = host && host.shadowRoot;
ok('启动按钮文案为「开始学习」',
  !!sr && sr.querySelector('#btnHost').textContent === '开始学习', sr ? sr.querySelector('#btnHost').textContent : '');
ok('暂停按钮初始为禁用外观', !!sr && sr.querySelector('#btnStop').style.pointerEvents === 'none', '');
ok('状态胶囊初始为「已暂停」', !!sr && sr.querySelector('#chip').textContent === '已暂停', sr ? sr.querySelector('#chip').textContent : '');

// 点主按钮
sr.querySelector('#btnHost').click();
await wait(300);

ok('点击后自动化已开启', w.__LXQ__.config().enabled === true, '');
ok('点击后学习区已锁定', w.__LXQ__.queue.inArea() === true, '');
const st = w.__LXQ__.queue.load();
ok('点击后自动完成扫清单（队列已建）', !!st && st.items.length === 2, st ? 'items=' + st.items.length : 'null');
ok('状态胶囊变为「运行中」', sr.querySelector('#chip').textContent === '运行中', sr.querySelector('#chip').textContent);
ok('按钮文案保持「开始学习」（不随状态变化）', sr.querySelector('#btnHost').textContent === '开始学习', sr.querySelector('#btnHost').textContent);
ok('暂停按钮变为可用', sr.querySelector('#btnStop').style.pointerEvents === 'auto', '');

['btnScan','btnCard','btnPick','btnReset'].forEach((id) => {
  ok('调试按钮已移除：' + id, !sr.querySelector('#' + id), sr.querySelector('#' + id) ? '仍存在' : '已移除');
});

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
