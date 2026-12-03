// 同名课程（真实数据：两门都叫「铸牢中华民族共同体意识」，讲师/学时不同）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const card = (t, who, hrs) => `<div class="Card--card--A"><div class="Card--card_detail--C">
  <div class="Card--card_title--T">${t}</div>
  <div class="Card--card_subtitle--S"><span>${who} · ${hrs}学时</span><span>某单位教授</span><span>学习人数:10万人</span></div>
</div></div>`;

const T = '铸牢中华民族共同体意识';
const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div style="display:flex"><div class="tab active">必修课(3)</div><div class="tab">选修课(0)</div></div>
  <div class="list">
    ${card('其他课程', '某某', '2')}
    ${card(T, '蒲长春', '1.5')}
    ${card(T, '关凯', '2')}
  </div></body></html>`,
  { url: 'http://wlxy.nmgdj.gov.cn/special/abc', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({ items: [], area: 'http://wlxy.nmgdj.gov.cn/special/abc', listUrl: 'http://wlxy.nmgdj.gov.cn/special/abc' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

const q = w.__LXQ__.queue;
const st = q.build(true);
ok('同名课程都会被保留（3 门）', st.items.length === 3, 'items=' + st.items.length + ' → ' + st.items.map(i => i.title.slice(0, 8)).join(','));
const dup = st.items.filter((i) => i.title === T);
ok('两门同名课程都有独立 key', dup.length === 2 && dup[0].key !== dup[1].key, dup.map((i) => i.key).join(' / '));
ok('两门的 sig 不同（讲师·学时）', dup[0].sig !== dup[1].sig, dup.map((i) => i.sig).join(' / '));

// 点击定位：应按 sig 找到正确的那张卡
const target = dup[1];   // 关凯 · 2学时
const el = q.findByTitle(target.title, target.sig);
ok('按 sig 定位到正确的同名卡片', !!el && el.textContent.indexOf(T) === 0 && !(el.closest('.Card--card--A')).textContent.indexOf('蒲长春') > -1,
  el ? el.textContent.slice(0, 12) : 'null');
const cardEl = el && el.closest ? el.closest('.Card--card--A') : null;
ok('定位到的卡片属于关凯那条', !!cardEl && cardEl.textContent.indexOf('关凯') !== -1,
  cardEl ? cardEl.textContent.slice(6, 20) : 'null');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
