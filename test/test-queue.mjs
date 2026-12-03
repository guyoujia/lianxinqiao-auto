// 必修课队列测试
//   1) 只挑「必修」，选修被排除；顺序与页面一致
//   2) 已完成（100%/已完成）的被跳过，从第一门未完成的开始
//   3) 打开课程时优先用 href 跳转（避免新标签页丢控制权）
//   4) 同一门课重试 3 次后跳过，不卡死
//   5) 全部完成后自动停用开关
//   6) 页面没有「必修」标记时，退化为「全部课程都是必修」
//   7) 学时读数能解析出来
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

function card(name, href, tag, progress) {
  return `<div class="course-item">
    <a href="${href}"><div class="course-name">${name}</div></a>
    ${tag ? `<span class="tag">${tag}</span>` : ''}
    <span class="course-progress">${progress}</span>
  </div>`;
}

function makeDom(html, url = 'http://xy.nmgdj.gov.cn/study/list') {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
    url, runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 60, top: 0, left: 0, right: 200, bottom: 60, x: 0, y: 0 });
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

// ---------------- 场景 1：混合必修/选修 ----------------
const html1 = `
  <div class="section-title">必修课</div>
  <div class="course-list">
    ${card('第一章 政治理论专题', '/course/1', '必修', '已完成 100%')}
    ${card('第二章 网络安全基础', '/course/2', '必修', '学习中 60%')}
    ${card('第三章 保密工作实务', '/course/3', '必修', '未开始')}
    ${card('选修 A 公文写作', '/course/9', '选修', '未开始')}
  </div>
  <div class="hours">已获学时 12/40</div>`;

const w1 = makeDom(html1);
const q1 = w1.__LXQ__.queue;
const st1 = q1.build(true);

ok('识别出 3 门必修课', st1 && st1.items.length === 3, '实际 ' + (st1 ? st1.items.length : 'null'));
ok('选修被排除', st1 && st1.items.every((i) => !/选修/.test(i.title)), st1 ? st1.items.map((i) => i.title).join(' / ') : '');
ok('顺序与页面一致', st1 && st1.items[0].title.indexOf('第一章') === 0 && st1.items[2].title.indexOf('第三章') === 0,
  st1 ? st1.items.map((i) => i.title.slice(0, 6)).join(' → ') : '');
ok('已完成的那门被标记为完成', st1 && st1.items[0].completed === true && st1.items[1].completed === false,
  st1 ? '第一门 completed=' + st1.items[0].completed : '');

const next1 = q1.next();
ok('下一门从「学习中」的那门开始', next1 && next1.title.indexOf('第二章') === 0, next1 ? next1.title : 'null');

let picked = null;
q1.hook = (u) => { picked = u; };
q1.open(next1);
ok('优先用 href 跳转（不开新标签）', picked === 'http://xy.nmgdj.gov.cn/course/2', String(picked));
ok('打开后 attempts 记为 1', next1.attempts === 1, 'attempts=' + next1.attempts);

// ---------------- 场景 2：进度提升会重置重试次数 ----------------
q1.open(next1); q1.open(next1);            // attempts 累计到 3
// 平台把进度从 60% 刷新到 80%，说明这轮学习有效
const spans = w1.document.querySelectorAll('.course-progress');
spans[1].textContent = '学习中 80%';
const st1b = q1.build(true);
const it2 = st1b.items.find((i) => i.title.indexOf('第二章') === 0);
ok('进度提升后重试次数清零', it2 && it2.attempts === 0, it2 ? 'attempts=' + it2.attempts : 'null');

// ---------------- 场景 3：重试上限（5 次） ----------------
for (let i = 0; i < 5; i++) q1.open(it2);
const next2 = q1.next();
ok('重试 5 次后跳过该门，转向下一门', next2 && next2.title.indexOf('第三章') === 0, next2 ? next2.title : 'null');

// ---------------- 场景 4：全部完成 ----------------
const html2 = `
  <div class="course-list">
    ${card('第一章 政治理论专题', '/course/1', '必修', '已完成 100%')}
    ${card('第二章 网络安全基础', '/course/2', '必修', '已完成 100%')}
    ${card('第三章 保密工作实务', '/course/3', '必修', '已完成')}
  </div>
  <div class="hours">已获学时 40/40</div>`;
const w2 = makeDom(html2);
const q2 = w2.__LXQ__.queue;
const st2 = q2.build(true);
ok('全部完成时 next() 返回空', st2 && q2.next() === null, st2 ? 'items=' + st2.items.length : 'null');

let picked2 = null;
q2.hook = (u) => { picked2 = u; };
w2.__LXQ__.set({ enabled: true });   // 先处于开启状态
q2.setArea();                        // 相当于用户点了「开始」
q2.navAt = 0; q2.listAt = 0;
q2.step();
await wait(100);
ok('全部完成后不再进入任何课程', picked2 === null, 'picked=' + picked2);
ok('全部完成后保持待命（开关不被关掉）', w2.__LXQ__.config().enabled === true, 'enabled=' + w2.__LXQ__.config().enabled);
ok('标记为全部学完', q2.allDone === true, 'allDone=' + q2.allDone);
ok('学时读数解析正常', /40\/40/.test(q2.readHours()), q2.readHours());

// ---------------- 场景 5：没有必修标记 ----------------
const html3 = `<div class="course-list">
  ${card('课程甲', '/c/1', '', '未开始')}
  ${card('课程乙', '/c/2', '', '未开始')}
</div>`;
const w3 = makeDom(html3, 'http://xy.nmgdj.gov.cn/study/list2');
const q3 = w3.__LXQ__.queue;
const st3 = q3.build(true);
ok('无必修标记时退化为全部课程', st3 && st3.items.length === 2, st3 ? 'items=' + st3.items.length : 'null');

// ---------------- 场景 6：页头文案干扰（学习中心 / 按顺序学完） ----------------
const html4 = `
  <div class="wrap">
    <h1>学习中心</h1>
    <div class="sub">本地模拟页：验证「自动按顺序学完必修课」</div>
    <div class="course-list">
      ${card('第一章 政治理论专题', '/course/1', '必修', '未开始')}
      ${card('第二章 网络安全基础', '/course/2', '必修', '未开始')}
    </div>
  </div>`;
const w4 = makeDom(html4, 'http://xy.nmgdj.gov.cn/study/list4');
const q4 = w4.__LXQ__.queue;
const st4 = q4.build(true);
ok('页头含「学习中心」「学完」不误判完成',
  st4 && st4.items.length === 2 && st4.items.every((i) => !i.completed && i.percent === 0),
  st4 ? st4.items.map((i) => i.title.slice(0, 6) + ':' + i.percent + '%' + (i.completed ? '/完成' : '')).join(' ') : 'null');

// ---------------- 场景 7：分类报告（必修/选修 × 已学/未学） ----------------
const html5 = `<div class="course-list">
  ${card('第一章 政治理论专题', '/course/1', '必修', '已完成 100%')}
  ${card('第二章 网络安全基础', '/course/2', '必修', '未开始')}
  ${card('选修 A 公文写作', '/course/9', '选修', '学习中 40%')}
  ${card('选修 B 应急管理', '/course/8', '选修', '未开始')}
</div>`;
const w5 = makeDom(html5, 'http://xy.nmgdj.gov.cn/study/list5');
const q5 = w5.__LXQ__.queue;
const rep = q5.report();
ok('报告统计：必修 2 / 选修 2', rep.stat.req === 2 && rep.stat.opt === 2, JSON.stringify(rep.stat));
ok('报告统计：已完成 1 / 学习中 1 / 未开始 2',
  rep.stat.done === 1 && rep.stat.doing === 1 && rep.stat.todo === 2, JSON.stringify(rep.stat));
ok('逐条给出类型与状态', rep.rows[0].kind === '必修' && rep.rows[0].status === '已完成' &&
  rep.rows[2].kind === '选修' && rep.rows[2].percent === 40,
  rep.rows.map((r) => r.kind + ':' + r.status).join(' '));
const text = q5.reportText();
ok('文本表格包含必修/选修标记', /\[必修\]/.test(text) && /\[选修\]/.test(text), text.split('\n')[1]);

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
