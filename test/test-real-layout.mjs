// 按「连心桥」真实页面结构复刻的识别测试
//   依据截图特征：
//     · 顶部是 必修课(16) / 选修课(4) 标签页，卡片上并没有「必修」字样
//     · 卡片没有 <a href>，整卡点击进入
//     · 标题下面跟一行更长的人物简介（老逻辑会误把简介当标题）
//     · 状态是「已完成 / 未学习」徽标，没有百分比
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

// 一张卡：封面 + 标题(20px) + 署名(14px) + 人物简介(14px，比标题长) + 统计行 + 状态徽标
function card(title, teacher, desc, status) {
  return `<div class="course-card">
    <div class="cover"><img src="cover.png" alt=""></div>
    <div class="info">
      <div class="course-name" style="font-size:20px;font-weight:600">${title}</div>
      <div class="teacher" style="font-size:14px">${teacher} · 2.5学时</div>
      <div class="desc" style="font-size:14px">${desc}</div>
      <div class="stat-row" style="font-size:13px">
        <span>学习人数:17.64万人</span><span>观看次数:40.26万次</span>
      </div>
      <div class="status" style="font-size:15px">${status}</div>
    </div>
  </div>`;
}

function makeDom(body, tabCount) {
  const html = `<!DOCTYPE html><html><body>
    <div class="tabs">
      <div class="tab active" style="background:#ff8a00">必修课(${tabCount.req})</div>
      <div class="tab" style="background:transparent">选修课(${tabCount.opt})</div>
    </div>
    <div class="course-list">${body}</div>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'http://xy.nmgdj.gov.cn/study/index', runScripts: 'dangerously', pretendToBeVisual: true });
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

const CARDS =
  card('推进国家安全体系和能力现代化，建设更高水平平安中国', '马宝成',
       '中共中央党校（国家行政学院）政治和法律教研部教授、博士生导师', '已完成') +
  card('学习贯彻习近平法治思想 完善中国特色社会主义法治体系', '韩春晖',
       '中共中央党校（国家行政学院）政治和法律教研部教授、博士生导师', '未学习') +
  card('网络安全责任制与数据安全法解读', '李明',
       '中国政法大学网络法学研究院院长、教授', '未学习') +
  card('新时代保密工作实务', '王强',
       '国家保密局宣传教育中心主任', '已完成');

// ---------------- 1. 基础识别 ----------------
const w1 = makeDom(CARDS, { req: 4, opt: 4 });
const q1 = w1.__LXQ__.queue;
const rep = q1.report();

ok('卡片都能认出来（4 张）', rep.stat.total === 4, 'total=' + rep.stat.total);
ok('归属判为必修（来自顶部 Tab）', rep.stat.req === 4, 'req=' + rep.stat.req + ' opt=' + rep.stat.opt);
ok('标题取的是课程名，不是人物简介',
  rep.rows[0].title.indexOf('推进国家安全体系和能力现代化') === 0 &&
  !/教授|博士生导师/.test(rep.rows[0].title),
  '标题=' + rep.rows[0].title.slice(0, 24));
ok('第二张卡标题也正确',
  rep.rows[1].title.indexOf('学习贯彻习近平法治思想') === 0, '标题=' + rep.rows[1].title.slice(0, 20));
ok('「已完成」判为已学', rep.rows[0].status === '已完成' && rep.rows[0].done === true, rep.rows[0].status);
ok('「未学习」判为未学', rep.rows[1].status === '未开始' && rep.rows[1].done === false, rep.rows[1].status);
ok('统计：已完成 2 / 未开始 2',
  rep.stat.done === 2 && rep.stat.todo === 2, JSON.stringify(rep.stat));

// ---------------- 2. 队列顺序与入口 ----------------
const st1 = q1.build(true);
ok('队列按页面顺序排列', st1.items[0].title.indexOf('推进国家安全') === 0 && st1.items[3].title.indexOf('新时代保密') === 0,
  st1.items.map((i) => i.title.slice(0, 4)).join(' → '));

const nxt = q1.next();
ok('下一门是第一条未完成的', nxt && nxt.title.indexOf('学习贯彻') === 0, nxt ? nxt.title.slice(0, 16) : 'null');

let picked = null;
q1.hook = (u) => { picked = u; };
const opened = q1.open(nxt);
ok('没有 href 时改为点击卡片标题', opened === true && picked === null, 'opened=' + opened);

// ---------------- 3. Tab 已激活时不该重复点击 ----------------
ok('必修 Tab 已激活时不再点击', q1.ensureRequiredTab() === false, 'tabContext=' + q1.tabContext());

// ---------------- 4. 停在选修页时应切回必修 ----------------
const w2 = makeDom(CARDS, { req: 4, opt: 4 });
w2.document.querySelectorAll('.tab')[0].className = 'tab';
w2.document.querySelectorAll('.tab')[1].className = 'tab active';
w2.document.querySelectorAll('.tab')[0].style.background = 'transparent';
w2.document.querySelectorAll('.tab')[1].style.background = '#ff8a00';
const q2 = w2.__LXQ__.queue;
ok('能识别出当前在选修页', q2.tabContext() === 'opt', 'tabContext=' + q2.tabContext());
const switched = q2.ensureRequiredTab();
ok('会主动切回必修页', switched === true, 'ensure=' + switched);

// ---------------- 5. Tab 标注 16 门但只渲染 4 门 → 先滚动加载，不急着开课 ----------------
const w3 = makeDom(CARDS, { req: 16, opt: 4 });
const q3 = w3.__LXQ__.queue;
let opened3 = null;
q3.hook = (u) => { opened3 = u; };
q3.build(true);
q3.setArea();       // 用户先点了「开始」
q3.navAt = 0; q3.listAt = 0;
q3.step();
ok('门数不足时先逐屏收集而不是直接开课', opened3 === null && !!q3.harvest,
  'opened=' + opened3 + ' harvest=' + JSON.stringify(q3.harvest));

// ---------------- 6. 无 href + 点不动 → 用 data-id 直接拼详情页 ----------------
const htmlId = `<div class="tabs">
    <div class="tab active" style="background:#ff8a00">必修课(1)</div>
    <div class="tab" style="background:transparent">选修课(0)</div>
  </div>
  <div class="course-list">
    <div class="course-card" data-id="cmJsg7qlp00115b3eh5ju83ic">
      <div class="cover"><img src="c.png" alt=""></div>
      <div class="info">
        <div class="course-name" style="font-size:20px">学习贯彻习近平法治思想 完善中国特色社会主义法治体系</div>
        <div class="status" style="font-size:15px">未学习</div>
      </div>
    </div>
  </div>`;
const w8 = makeDom(htmlId, { req: 1, opt: 0 });
const q8 = w8.__LXQ__.queue;
let picked8 = null;
q8.hook = (u) => { picked8 = u; };
const st8 = q8.build(true);
const it8 = q8.next();
q8.open(it8);
await wait(8000);   // 等它把候选目标逐个点完
ok('点不动时用 data-id 拼出详情页地址',
  picked8 === 'http://xy.nmgdj.gov.cn/detail/cmJsg7qlp00115b3eh5ju83ic', String(picked8));

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
