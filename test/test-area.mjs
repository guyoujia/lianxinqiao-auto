// 学习区：登录落地页（专题培训）不得自动点卡片；锁定清单页后才动作
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const LANDING = `<div class="wrap">
  <h2>专题培训</h2>
  <div class="row">
    <div class="Card--card--AAA">
      <div class="Card--card_cover--BBB"><img src="a.png"></div>
      <div class="Card--card_detail--CCC">
        <div class="Card--card_title--DDD">学习贯彻习近平党建思想专题培训班</div>
        <div class="Card--card_subtitle--EEE">培训时间： 2026-08-03~2026-12-08 必修： 32.5 学时</div>
        <div><button>查看详情</button></div>
      </div>
    </div>
    <div class="Card--card--AAA">
      <div class="Card--card_cover--BBB"><img src="b.png"></div>
      <div class="Card--card_detail--CCC">
        <div class="Card--card_title--DDD">2026年度全区公务员（含参公人员）网络在线学习</div>
        <div class="Card--card_subtitle--EEE">培训时间： 2026-04-28~2027-01-15 必修： 34.5 学时 选修： 10 学时</div>
        <div><button>查看详情</button></div>
      </div>
    </div>
  </div>
</div>`;

const LIST = `<div style="display:flex"><div class="tab active">必修课(2)</div><div class="tab">选修课(1)</div></div>
<div class="list">
  <div class="Card--card--AAA"><div class="Card--card_detail--CCC">
    <div class="Card--card_title--DDD">推进国家安全体系和能力现代化</div>
    <div class="Card--card_subtitle--EEE">马宝成 · 2.5学时 已完成</div>
  </div></div>
  <div class="Card--card--AAA"><div class="Card--card_detail--CCC">
    <div class="Card--card_title--DDD">学习贯彻习近平法治思想</div>
    <div class="Card--card_subtitle--EEE">韩春晖 · 2.5学时 学习进度：15.98%</div>
  </div></div>
</div>`;

function makeDom(html, url, seeds = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, { url, runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(Object.assign({
    enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: false,
  }, seeds.cfg || {})));
  if (seeds.areaState) w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify(seeds.areaState));
  w.eval(CODE);
  return w;
}

// ---------- 1. 登录落地页：即使开关是开着的，也不许点 ----------
const w1 = makeDom(LANDING, 'https://wlxy.nmgdj.gov.cn/home');
let clicked1 = [];
w1.document.querySelectorAll('.Card--card--AAA').forEach((el, i) => el.addEventListener('click', () => clicked1.push(i)));

ok('落地页未锁定学习区', w1.__LXQ__.queue.inArea() === false, 'inArea=' + w1.__LXQ__.queue.inArea());
const rep1 = w1.__LXQ__.report();
ok('专题培训卡不被当成课程', rep1.stat.total === 0, 'total=' + rep1.stat.total);
await wait(2500);
ok('落地页没有发生任何点击', clicked1.length === 0, 'clicked=' + JSON.stringify(clicked1));

// ---------- 2. 在正确清单页按「开始」→ 锁定学习区 ----------
const w2 = makeDom(LIST, 'https://wlxy.nmgdj.gov.cn/study/list');
const q2 = w2.__LXQ__.queue;
q2.setArea();
ok('锁定后 inArea 为真', q2.inArea() === true, '');
const rep2 = w2.__LXQ__.report();
ok('清单页识别出必修 2 门', rep2.stat.req === 2, JSON.stringify(rep2.stat));

// ---------- 3. 换到课程详情页仍算学习区 ----------
const w3 = makeDom('<div>x</div>', 'https://wlxy.nmgdj.gov.cn/detail/cmJsg7qlp00115b3eh5ju83ic', {
  areaState: { items: [], area: 'https://wlxy.nmgdj.gov.cn/study/list', listUrl: 'https://wlxy.nmgdj.gov.cn/study/list' },
});
ok('课程详情页在区内', w3.__LXQ__.queue.inArea() === true, '');

// ---------- 4. 回到落地页则离开学习区 ----------
const w4 = makeDom(LANDING, 'https://wlxy.nmgdj.gov.cn/home', {
  areaState: { items: [], area: 'https://wlxy.nmgdj.gov.cn/study/list', listUrl: 'https://wlxy.nmgdj.gov.cn/study/list' },
});
ok('落地页不在区内', w4.__LXQ__.queue.inArea() === false, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
