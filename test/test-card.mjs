// 连心桥真实卡片结构（Card--card--*，无 data-id）识别与点击
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function card(title, who, extra) {
  return `<div>
  <div class="Card--card--QMqJQ9u" style="opacity: 1;">
    <div class="Card--card_cover--Qb07ved" style="padding-bottom: 56.25%;">
      <img src="https://wlxy.nmgdj.gov.cn/oss/x.png">
      <div class="Card--card_cover_tag--jlKa6Xt"> </div>
    </div>
    <div class="Card--card_detail--IIAdlMS">
      <div class="Card--card_title--jSFtSGt">${title}</div>
      <div class="Card--card_subtitle--Q0yPYbO">
        <span>${who} · 2.5学时</span>
        <span>中共中央党校（国家行政学院）政治和法律教研部教授、博士生导师</span>
        <span>学习人数:<span style="color:red">14.4万</span>人</span>
        <span>观看次数:<span style="color:red">31.68万</span>次</span>
        ${extra ? `<span>${extra}</span>` : ''}
      </div>
    </div>
  </div>
</div>`;
}

const html = `<!DOCTYPE html><html><body>
  <div style="display:flex;gap:10px">
    <div class="tab active">必修课(3)</div>
    <div class="tab">选修课(4)</div>
  </div>
  <div class="$id--container--RLlNTI3 $id--container_size5--A3hgvVL ">
    ${card('推进国家安全体系和能力现代化，建设更高水平平安中国', '马宝成', '已完成')}
    ${card('学习贯彻习近平法治思想 完善中国特色社会主义法治体系', '韩春晖', '学习进度：15.98%')}
    ${card('伟大建党精神与国防和军队现代化', '陈东恒', '')}
  </div>
</body></html>`;

const dom = new JSDOM(html, { url: 'http://wlxy.nmgdj.gov.cn/home', runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 1, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: false,
}));
w.eval(CODE);

const rep = w.__LXQ__.report();
ok('识别出 3 门课', rep.stat.total === 3, 'total=' + rep.stat.total);
ok('标题取 card_title，未混入人物简介',
  rep.rows[0].title === '推进国家安全体系和能力现代化，建设更高水平平安中国' && !/教授/.test(rep.rows[0].title),
  rep.rows[0].title.slice(0, 16));
ok('归属来自顶部 Tab（必修）', rep.stat.req === 3, JSON.stringify(rep.stat));
ok('「已完成」判为已学', rep.rows[0].done === true, rep.rows[0].status);
ok('「学习进度：15.98%」解析正确', Math.abs(rep.rows[1].percent - 15.98) < 0.01, String(rep.rows[1].percent));

// 点击：应该点在 Card--card 根节点上
const cards = w.document.querySelectorAll('.Card--card--QMqJQ9u');
let clickedIdx = [];
cards.forEach((el, i) => el.addEventListener('click', () => clickedIdx.push(i)));

const q = w.__LXQ__.queue;
q.build(true);          // 先扫描建队列，next() 依赖它
const it = q.next();
q.open(it);
await new Promise(r => setTimeout(r, 1600));
ok('点击落在 Card--card 根节点（第 2 张）', clickedIdx.indexOf(1) !== -1, JSON.stringify(clickedIdx));

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
