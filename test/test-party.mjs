// v1.23.0：党员专题学习按钮（默认关闭，点了才走流程）
//  - 非专题页点击 → 打开 partyMode → 跳 /special 查找
//  - /special：接口列表里找到在报名的「全区党员专题线上培训」→ 进 /special/<id>
//  - /special/<id>：读学时信息 → 锁定学习区 → 自动开始学习
//  - 找不到：提示用户自己打开页面，不自动开始；用户手动打开后再点按钮能直接开始
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const PARTY_ID = '5ab3f04c424b467990da94f5cee6a7e8';
const LIST_URL = 'https://wlxy.nmgdj.gov.cn/special';
const PARTY_URL = 'https://wlxy.nmgdj.gov.cn/special/' + PARTY_ID;

function baseCfg(over = {}) {
  return Object.assign({
    enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, autoOpt: false, autoSelf: false, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
  }, over);
}
const USER = JSON.stringify({ year: 2026, token: { access_token: 'test-token' }, userInfo: { id: 'u1', name: '测试' } });

function mkDom(url) {
  const dom = new JSDOM('<!DOCTYPE html><html><head><title>学习中心</title></head><body><div id="app"></div></body></html>', {
    url, runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 240, height: 320, top: 0, left: 0, right: 240, bottom: 320, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  w.localStorage.setItem('userState', USER);
  w.localStorage.setItem('publicConfig', JSON.stringify({ id: 'app' }));
  return w;
}

function makeResponse(obj) {
  const txt = JSON.stringify(obj);
  const r = {
    ok: true, status: 200,
    json: () => Promise.resolve(JSON.parse(txt)),
    text: () => Promise.resolve(txt),
  };
  r.clone = () => makeResponse(obj);
  return r;
}
function respond(obj) {
  return Promise.resolve(makeResponse(obj));
}

// routes: [{needle, body}]；body 可以是对象，也可以是返回 Promise 的函数
function installFetch(w, routes) {
  w.fetch = function (input) {
    const url = typeof input === 'string' ? input : ((input && input.url) || '');
    for (const rt of routes) {
      if (url.indexOf(rt.needle) >= 0) {
        if (typeof rt.body === 'function') return rt.body(url);
        return respond(rt.body);
      }
    }
    return respond({ code: 200, data: null });
  };
}

const DETAIL = { code: 200, message: '成功', data: {
  id: PARTY_ID, name: '全区党员专题线上培训', requiredCredit: '32', totalCredit: '41.5',
  myClassProgress: '7.81', completeCourseCredit: '2.5', requiredTotal: 17, notRequiredTotal: 5,
  courseList: [{ name: '一单元', isCell: false, courseArr: [
    { id: 'rel1', courseId: 'newcourse1', name: '党员必修一', isRequired: true, myCourseProgress: 0, credit: '2', teachers: [{ name: '甲' }] },
    { id: 'rel2', courseId: 'newcourse2', name: '党员必修二', isRequired: true, myCourseProgress: 100, credit: '2', teachers: [{ name: '乙' }] },
    { id: 'rel3', courseId: 'newcourse3', name: '党员选修一', isRequired: false, myCourseProgress: 0, credit: '1', teachers: [{ name: '丙' }] },
  ] }],
} };

const listWithParty = { code: 200, data: [
  { id: 'old-party', name: '全区党员专题线上培训', classStatus: 2 },              // 已结束的旧班：不能选
  { id: '309ffac0756a4cceb682a403fd7fd715', name: '全区基层党组织书记专题线上培训', classStatus: 1 }, // 书记班不算
  { id: PARTY_ID, name: '全区党员专题线上培训', classStatus: 1 },                 // ← 目标
  { id: 'f393fe4d4d1c4585926cf7abcc9296e4', name: '2026年度全区公务员（含参公人员）网络在线学习', classStatus: 1 },
] };

// ---------- A：默认关闭 + 按钮存在 + 点击后去 /special ----------
{
  const w = mkDom('https://wlxy.nmgdj.gov.cn/');
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg()));
  installFetch(w, []);
  w.eval(CODE);
  await wait(1400);
  const L = w.__LXQ__;
  ok('A1 v1.23.0 已加载', L && L.version === '1.23.0', L && L.version);
  ok('A2 默认 partyMode 关闭', L.config().partyMode === false, String(L.config().partyMode));
  const sr = w.document.getElementById('lxq-panel-host').shadowRoot;
  const btn = sr.querySelector('#btnParty');
  ok('A3 面板有「党员专题学习」按钮', !!btn && btn.textContent.trim() === '党员专题学习', btn && btn.textContent);
  ok('A4 默认按钮不是开启样式', !!btn && !/\bon\b/.test(btn.className), btn && btn.className);
  const navs = [];
  L.queue.hook = (u) => navs.push(u);
  btn.click();
  await wait(250);
  ok('A5 点击后 partyMode 打开', L.config().partyMode === true, String(L.config().partyMode));
  ok('A6 点击后跳转专题培训列表 /special', navs.some((u) => u === LIST_URL), JSON.stringify(navs));
  ok('A7 写入查找流程 flow=find', (() => {
    try { const f = JSON.parse(w.sessionStorage.getItem('lxq_party_flow_v1') || 'null'); return !!f && f.step === 'find'; } catch (e) { return false; }
  })(), String(w.sessionStorage.getItem('lxq_party_flow_v1')));
  ok('A8 按钮显示已开', sr.querySelector('#btnParty').textContent.indexOf('已开') >= 0, sr.querySelector('#btnParty').textContent);
  w.close();
}

// ---------- B：/special 页加载后，继续流程并找到目标班 ----------
{
  const w = mkDom(LIST_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  w.sessionStorage.setItem('lxq_party_flow_v1', JSON.stringify({ step: 'find', t: Date.now() }));
  installFetch(w, [
    { needle: 'get-class-list', body: listWithParty },
  ]);
  w.eval(CODE);
  const L = w.__LXQ__;
  const navs = [];
  L.queue.hook = (u) => navs.push(u);
  await wait(600);
  ok('B1 找到并进入党员专题 /special/<id>', navs.some((u) => u === PARTY_URL), JSON.stringify(navs));
  ok('B2 进入后 flow=enter 且 id 正确', (() => {
    try { const f = JSON.parse(w.sessionStorage.getItem('lxq_party_flow_v1') || 'null'); return !!f && f.step === 'enter' && f.id === PARTY_ID; } catch (e) { return false; }
  })(), String(w.sessionStorage.getItem('lxq_party_flow_v1')));
  ok('B3 没有误选「基层党组织书记」班', !navs.some((u) => u.indexOf('309ffac') >= 0), JSON.stringify(navs));
  ok('B4 日志提示找到党员专题', L.logs().some((l) => /找到.*全区党员专题线上培训/.test(l.msg)), '');
  w.close();
}

// ---------- C：/special/<id> 页 → 读学时 → 自动开始学习 ----------
{
  const w = mkDom(PARTY_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  w.sessionStorage.setItem('lxq_party_flow_v1', JSON.stringify({ step: 'enter', id: PARTY_ID, t: Date.now() }));
  installFetch(w, [{ needle: 'get-online-class-detail', body: DETAIL }]);
  w.eval(CODE);
  const L = w.__LXQ__;
  const navs = [];
  L.queue.hook = (u) => navs.push(u);
  await wait(500);
  let logs = L.logs().map((l) => l.msg).join('\n');
  ok('C1 自动打开自动化开关', L.config().enabled === true, String(L.config().enabled));
  ok('C2 自动锁定学习区为当前专题班', L.queue.inArea() === true, 'inArea=' + L.queue.inArea());
  ok('C3 记录 classId 为党员专题班', (L.queue.load() || {}).classId === PARTY_ID, (L.queue.load() || {}).classId);
  ok('C4 stage 为必修 req', L.queue.stage === 'req', L.queue.stage);
  ok('C5 日志读取到学时信息（2 门 / 4 学时，已完成 1 门 / 2 学时）',
    logs.indexOf('必修 2 门 / 4 学时') >= 0 && logs.indexOf('已完成 1 门 / 2 学时') >= 0, '');
  ok('C6 日志显示总进度 7.81%', logs.indexOf('总进度 7.81%') >= 0, '');
  ok('C7 flow 已清掉（不重复走流程）', !w.sessionStorage.getItem('lxq_party_flow_v1'), String(w.sessionStorage.getItem('lxq_party_flow_v1')));

  await wait(4500);   // Engine 无视频 3 拍后 Queue.step → buildFromApi → open
  const st = L.queue.load() || {};
  const titles = (st.items || []).map((it) => it.title);
  ok('C8 队列已建成党员专题必修 2 门', titles.length === 2 && titles.every((t) => /^党员必修/.test(t)), JSON.stringify(titles));
  ok('C9 已完成的那门标记 completed', (st.items || []).some((it) => it.title === '党员必修二' && it.completed === true), '');
  ok('C10 自动准备打开第一门未完成课', navs.length >= 1 && /\/detail\/newcourse1(?:\?|$)/.test(navs[0]), JSON.stringify(navs));
  w.close();
}

// ---------- D：找不到 → 提示用户手动打开；手动页点按钮可直接开始 ----------
{
  const w = mkDom(LIST_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  w.sessionStorage.setItem('lxq_party_flow_v1', JSON.stringify({ step: 'find', t: Date.now() }));
  installFetch(w, [{ needle: 'get-class-list', body: { code: 200, data: [
    { id: '309ffac0756a4cceb682a403fd7fd715', name: '全区基层党组织书记专题线上培训', classStatus: 1 },
    { id: 'f393fe4d4d1c4585926cf7abcc9296e4', name: '2026年度全区公务员（含参公人员）网络在线学习', classStatus: 1 },
  ] } }]);
  w.eval(CODE);
  const L = w.__LXQ__;
  const navs = [];
  L.queue.hook = (u) => navs.push(u);
  await wait(600);
  const logs = L.logs().map((l) => l.msg).join('\n');
  ok('D1 找不到时给出提示', logs.indexOf('未找到') >= 0, logs.slice(-200));
  ok('D2 提示让用户自己打开后再点按钮', logs.indexOf('自己打开党员专题学习') >= 0, '');
  ok('D3 找不到时没有自动开始', L.config().enabled === false && navs.length === 0, 'enabled=' + L.config().enabled + ' navs=' + JSON.stringify(navs));
  ok('D4 找不到时清掉流程', !w.sessionStorage.getItem('lxq_party_flow_v1'), '');
  ok('D5 状态栏给出提示', /未找到/.test(L.status()), L.status());
  w.close();

  // 用户手动打开 /special/<id> 页面：不点不会动；点了按钮直接用本页学时信息开始
  const w2 = mkDom(PARTY_URL);
  w2.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  installFetch(w2, [{ needle: 'get-online-class-detail', body: DETAIL }]);
  w2.eval(CODE);
  const L2 = w2.__LXQ__;
  const navs2 = [];
  L2.queue.hook = (u) => navs2.push(u);
  await wait(1400);
  ok('D6 手动打开页面但没点按钮时不自动开始', L2.config().enabled === false, String(L2.config().enabled));
  const sr2 = w2.document.getElementById('lxq-panel-host').shadowRoot;
  sr2.querySelector('#btnParty').click();
  await wait(800);
  ok('D7 手动页面点「党员专题学习」后读取学时并开始', L2.config().enabled === true && L2.queue.inArea() === true, '');
  ok('D8 手动页面点击后日志有学时信息', L2.logs().some((l) => /必修 2 门 \/ 4 学时/.test(l.msg)), '');
  w2.close();
}

// ---------- E：读不到学时信息（网络错误）→ 只提示，不开始、不猜身份 ----------
{
  const w = mkDom(PARTY_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg()));
  installFetch(w, [{ needle: 'get-online-class-detail', body: () => Promise.reject(new Error('network down')) }]);
  w.eval(CODE);
  const L = w.__LXQ__;
  L.queue.hook = () => {};
  await wait(1400);
  const sr = w.document.getElementById('lxq-panel-host').shadowRoot;
  sr.querySelector('#btnParty').click();
  await wait(600);
  const logs = L.logs().map((l) => l.msg).join('\n');
  ok('E1 读不到学时信息时提示读取失败', logs.indexOf('读取学时信息失败') >= 0, logs.slice(-200));
  ok('E2 没有猜测/宣称非党员身份', logs.indexOf('不是党员') < 0, '');
  ok('E3 读取失败时不自动开始', L.config().enabled === false, String(L.config().enabled));
  ok('E4 读取失败后流程清掉，不循环重试', !w.sessionStorage.getItem('lxq_party_flow_v1'), '');
  w.close();
}

// ---------- F：在党员专题的课程播放页点按钮 → 先回 /special/<id> 再开始（不把 detail 记为学习区）----------
{
  const w = mkDom('https://wlxy.nmgdj.gov.cn/detail/newcourse1?classId=' + PARTY_ID);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  installFetch(w, [{ needle: 'get-online-class-detail', body: DETAIL }]);
  w.eval(CODE);
  const L = w.__LXQ__;
  const navs = [];
  L.queue.hook = (u) => navs.push(u);
  await wait(1400);
  ok('F1 详情页未点按钮不自动开始', L.config().enabled === false, String(L.config().enabled));
  w.document.getElementById('lxq-panel-host').shadowRoot.querySelector('#btnParty').click();
  await wait(600);
  ok('F2 详情页点按钮后先回专题班清单页', navs.some((u) => u === PARTY_URL), JSON.stringify(navs));
  ok('F3 回清单前不把 detail 设为学习区', L.queue.inArea() === false && L.config().enabled === false, '');
  ok('F4 flow 记为 enter id=党员专题', (() => {
    try { const f = JSON.parse(w.sessionStorage.getItem('lxq_party_flow_v1') || 'null'); return !!f && f.step === 'enter' && f.id === PARTY_ID; } catch (e) { return false; }
  })(), String(w.sessionStorage.getItem('lxq_party_flow_v1')));
  w.close();
}

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
