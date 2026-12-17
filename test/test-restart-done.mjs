// v1.21.1：平台新增专题班后，历史「全部完成」锁不能把「开始学习」卡死
// 场景：旧班 16 门全完成 → 停在 allDone 状态 → 用户打开新专题班点「开始学习」
// 期望：锁被解除、队列换成新班必修课、下一门指向新班第一门未完成课
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const OLD_URL = 'https://wlxy.nmgdj.gov.cn/special/f393fe4d4d1c4585926cf7abcc9296e4';
const NEW_URL = 'https://wlxy.nmgdj.gov.cn/special/5ab3f04c424b467990da94f5cee6a7e8';

const html = `<div style="display:flex"><div class="tab active">必修课(17)</div><div class="tab">选修课(5)</div></div>`;
const dom = new JSDOM(`<!DOCTYPE html><html><head><title>学习中心</title></head><body>${html}</body></html>`, {
  url: NEW_URL, runScripts: 'dangerously', pretendToBeVisual: true,
});
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};

// 旧班遗留状态：16 门全完成 → allDone 持久化为 true；配置是「已暂停」
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [{ key: 'api:old', title: '旧班已完成课', sig: '', href: OLD_URL + '/detail/old', order: 0,
    percent: 100, bestPercent: 100, completed: true, attempts: 0, skipped: false, credit: 2.5 }],
  createdAt: Date.now() - 86400000, area: OLD_URL, listUrl: OLD_URL, areaAt: Date.now() - 86400000,
  classId: 'f393fe4d4d1c4585926cf7abcc9296e4', schema: 3, fromApi: true,
  stage: 'req', allDone: true, allDoneAt: Date.now() - 3600000,
}));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
  autoNext: true, autoOpt: false, autoSelf: false, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
}));

// 新班的专题班详情接口响应（脚本的接口捕获里能拿到）
const detail = { code: 200, data: { id: '5ab3f04c424b467990da94f5cee6a7e8', name: '全区党员专题线上培训',
  courseList: [{ name: '一单元', isCell: false, courseArr: [
    { id: 'rel1', courseId: 'newcourse1', name: '新班必修一', isRequired: true, myCourseProgress: 0, credit: '2', teachers: [{ name: '甲' }] },
    { id: 'rel2', courseId: 'newcourse2', name: '新班必修二', isRequired: true, myCourseProgress: 100, credit: '2', teachers: [{ name: '乙' }] },
    { id: 'rel3', courseId: 'newcourse3', name: '新班选修一', isRequired: false, myCourseProgress: 0, credit: '1', teachers: [{ name: '丙' }] },
  ] }] } };

w.eval(CODE);
await wait(1200);

ok('启动后恢复历史「全部完成」锁', w.__LXQ__.queue.allDone === true, 'allDone=' + w.__LXQ__.queue.allDone);
ok('启动时不在旧班学习区（未误判为进行中）', w.__LXQ__.queue.inArea() === false, '');

// 点面板「开始学习」前，先让接口捕获里有新班数据（模拟页面刚加载完接口返回）
w.__LXQ__.injectCapture('https://wlxy.nmgdj.gov.cn/api/v5/edu/classes-v2/get-online-class-detail', JSON.stringify(detail));
// 阻止 jsdom 尝试真的跳转：只记录 Queue.navigate 要去的详情页地址
const opened = [];
w.__LXQ__.queue.hook = function (url) { opened.push(url); };

const sr = w.document.getElementById('lxq-panel-host').shadowRoot;
sr.querySelector('#btnHost').click();
await wait(400);

ok('点「开始学习」后 allDone 解锁', w.__LXQ__.queue.allDone === false, 'allDone=' + w.__LXQ__.queue.allDone);
ok('持久化状态里的 allDone 也被清掉',
  JSON.parse(w.localStorage.getItem('lxq_auto_queue_v1') || '{}').allDone !== true,
  'stored=' + JSON.parse(w.localStorage.getItem('lxq_auto_queue_v1') || '{}').allDone);
ok('自动化开关已打开', w.__LXQ__.config().enabled === true, '');
ok('学习区已锁定为新专题班', w.__LXQ__.queue.inArea() === true, '');

await wait(4500);   // 引擎无视频 3 拍后调用 Queue.step → buildFromApi → next → open
const st = w.__LXQ__.queue.load() || {};
const titles = (st.items || []).map((it) => it.title);

ok('队列已从旧班换成了新班必修课', st.items && st.items.length === 2 && titles.every((t) => /^新班必修/.test(t)),
  'items=' + JSON.stringify(titles));
ok('新班已完成的那门被标为 completed', (st.items || []).some((it) => it.title === '新班必修二' && it.completed === true), '');
ok('下一门指向新班未完成的第一门', opened.length === 1 && /\/detail\/newcourse1(?:\?|$)/.test(opened[0]), 'opened=' + JSON.stringify(opened));
ok('currentKey 指向新班第一门未完成课', st.currentKey === 'api:newcourse1', 'currentKey=' + st.currentKey);
ok('新班 classId 已记录', st.classId === '5ab3f04c424b467990da94f5cee6a7e8', 'classId=' + st.classId);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
