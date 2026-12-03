// 接口驱动清单：注入真实结构的接口响应，验证解析结果
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const courseArr = [
  { id: 'relA', courseId: 'cA', name: '推进国家安全体系和能力现代化', isRequired: true, myCourseProgress: 100, credit: 2.5, teachers: [{ name: '马宝成' }] },
  { id: 'relB', courseId: 'cB', name: '铸牢中华民族共同体意识', isRequired: true, myCourseProgress: 100, credit: 1.5, teachers: [{ name: '蒲长春' }] },
  { id: 'relC', courseId: 'cC', name: '铸牢中华民族共同体意识', isRequired: true, myCourseProgress: null, credit: 2, teachers: [{ name: '关凯' }] },
  { id: 'relD', courseId: 'cD', name: '树立积极老龄观，把养老变享老', isRequired: true, myCourseProgress: 21.4, credit: 2, teachers: [{ name: '吴玉韶' }] },
  { id: 'relE', courseId: 'cE', name: '学习贯彻《保密法》筑牢北疆安全稳定屏障', isRequired: false, myCourseProgress: 100, credit: 2, teachers: [{ name: '徐尚乐' }] },
  { id: 'relF', courseId: 'cF', name: '心理压力的影响因素与积极心理学', isRequired: false, myCourseProgress: null, credit: 1.5, teachers: [{ name: '刘翔平' }] }
];
const resp = JSON.stringify({ data: { id: 'f393fe', courseList: [{ name: '一单元', courseArr: courseArr }] }, code: 200 });

const dom = new JSDOM('<!DOCTYPE html><html><body><div>x</div></body></html>', {
  url: 'https://wlxy.nmgdj.gov.cn/special/f393fe4d4d1c4585926cf7abcc9296e4',
  runScripts: 'dangerously', pretendToBeVisual: true });
const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 40, top: 0, left: 0, right: 200, bottom: 40, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_queue_v1', JSON.stringify({
  items: [], area: 'https://wlxy.nmgdj.gov.cn/special/f393fe4d4d1c4585926cf7abcc9296e4',
  listUrl: 'https://wlxy.nmgdj.gov.cn/special/f393fe4d4d1c4585926cf7abcc9296e4' }));
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], rate: 2, lockRate: true, autoNext: true, autoOpt: true,
  killDialog: true, keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 30, maxMinutes: 0, showPanel: false }));
w.eval(CODE);

// 注入接口响应
const n = w.__LXQ__.injectCapture('/api/v5/edu/classes-v2/get-online-class-detail', resp);
ok('响应已注入', n >= 1, 'captures=' + n);

const items = w.__LXQ__.apiList.items(true);
ok('解析出 6 门课', items.length === 6, 'items=' + items.length);

const stats = w.__LXQ__.apiList.stats();
ok('统计：必修 4 / 选修 2', stats.req === 4 && stats.opt === 2, JSON.stringify(stats));
ok('统计：必修已完成 2', stats.reqDone === 2, 'reqDone=' + stats.reqDone);

const dup = items.filter((i) => i.title === '铸牢中华民族共同体意识');
ok('同名课程键不同', dup.length === 2 && dup[0].key !== dup[1].key, dup.map((d) => d.key).join(' / '));

const nullOne = items.filter((i) => i.key === 'api:cC')[0];
ok('myCourseProgress 为 null 视为 0', nullOne && nullOne.percent === 0 && nullOne.done === false, JSON.stringify(nullOne && { p: nullOne.percent, d: nullOne.done }));

ok('生成详情页跳转地址', items[0].href === 'https://wlxy.nmgdj.gov.cn/detail/cA?classId=f393fe4d4d1c4585926cf7abcc9296e4', items[0].href);

// 用接口数据建队列（必修阶段）
const q = w.__LXQ__.queue;
q.stage = 'req';
const st = q.buildFromApi();
ok('队列只含必修 4 门', st.items.length === 4, 'items=' + st.items.length);
ok('按清单顺序取第一门未完成（cC 在 cD 之前）', q.next().key === 'api:cC', q.next().key);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
