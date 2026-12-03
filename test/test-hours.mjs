// 学时/总进度解析 + 必修完成转选修
// 结构与真实页面一致（class 名带哈希，$id 前缀；进度条用 aria-valuenow）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

const PROGRESS = `
<div class="$id--progress--q1upoII">
  <div class="$id--progress_status--dZeiJsN">
    <div class="$id--progress_status_item--Sy99PdO">已获得：<span style="font-size: 24px;">8.5</span>/44.5学时<span class="$id--creditText--ee0R19U">（进度计算规则为必修学时+选修必须学时）</span></div>
    <div class="$id--progress_status_item--Sy99PdO">总进度：<span>33.62%</span></div>
  </div>
  <div role="progressbar" aria-valuenow="33.62" aria-valuemin="0" aria-valuemax="100" class="next-progress-line next-large">
    <div class="next-progress-line-container"><div class="next-progress-line-underlay">
      <div class="next-progress-line-overlay next-progress-line-overlay-warning" style="width: 33.62%;"></div>
    </div></div>
  </div>
</div>`;

function card(title, tag, status) {
  return `<div class="course-card"><div class="info">
    <div class="course-name" style="font-size:20px">${title}</div>
    ${tag ? `<span class="tag">${tag}</span>` : ''}
    <div class="status" style="font-size:15px">${status}</div>
  </div></div>`;
}

function makeDom(body, url = 'http://xy.nmgdj.gov.cn/home') {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${body}</body></html>`, { url, runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 220, height: 320, top: 0, left: 0, right: 220, bottom: 320, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 1, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: false,
  }));
  w.eval(CODE);
  return w;
}

// ---------------- 1. 学时解析 ----------------
const w1 = makeDom(`${PROGRESS}
  <div class="tabs">
    <div class="tab active">必修课(2)</div>
    <div class="tab">选修课(1)</div>
  </div>
  <div class="course-list">
    ${card('第一章 政治理论专题', '必修', '已完成')}
    ${card('第二章 网络安全基础', '必修', '已完成')}
    ${card('选修 A 公文写作', '选修', '未学习')}
  </div>`);

const hours = w1.__LXQ__.hours ? w1.__LXQ__.hours.read() : null;
ok('读到已获得/总学时', hours && hours.got === 8.5 && hours.total === 44.5, JSON.stringify(hours));
ok('读到总进度百分比', hours && Math.abs(hours.percent - 33.62) < 0.01, hours ? String(hours.percent) : 'null');
ok('总进度未达标时 done() 为假', w1.__LXQ__.hours.done() === false, '');
ok('学时摘要文本', /8\.5\/44\.5/.test(w1.__LXQ__.hours.text()), w1.__LXQ__.hours.text());

// ---------------- 2. 必修写完后转选修 ----------------
const q = w1.__LXQ__.queue;
q.build(true);
q.setArea();        // 用户先点了「开始」
const st = q.load();
ok('必修阶段识别 2 门必修', st.items.length === 2 && st.items.every(i => i.completed), st.items.map(i => i.title.slice(0, 6)).join(','));

let opened = null;
q.hook = (u) => { opened = u; };
q.navAt = 0; q.listAt = 0;
q.step();
await wait(120);
ok('必修全完成且总进度不足 → 切到选修阶段', q.stage === 'opt', 'stage=' + q.stage);

// 切到选修阶段后，队列只应包含选修课
q.tabAt = 0;
const st2 = q.build(true);
ok('选修阶段队列只含选修课', st2.items.length === 1 && /选修/.test(st2.items[0].title), st2.items.map(i => i.title.slice(0, 8)).join(','));

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
