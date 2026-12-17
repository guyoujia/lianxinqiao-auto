// v1.23.0：党员专题学习进度在看板里的显示 / 刷新 / 非党员账号不显示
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
const USER = JSON.stringify({ year: 2026, token: { access_token: 't' }, userInfo: { id: 'u1', name: '测试' } });

function baseCfg(over = {}) {
  return Object.assign({
    enabled: false, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 2, lockRate: true,
    autoNext: true, autoOpt: false, autoSelf: false, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
  }, over);
}
function mkDom(url) {
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body><div id="app"></div></body></html>', {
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
  const r = { ok: true, status: 200, json: () => Promise.resolve(JSON.parse(txt)), text: () => Promise.resolve(txt) };
  r.clone = () => makeResponse(obj);
  return r;
}
function respond(obj) { return Promise.resolve(makeResponse(obj)); }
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

function detail(over = {}) {
  return { code: 200, data: Object.assign({
    id: PARTY_ID, name: '全区党员专题线上培训', requiredCredit: '32', totalCredit: '41.5',
    myClassProgress: '7.81', completeCourseCredit: '2.5', requiredTotal: 17, notRequiredTotal: 5,
    courseList: [{ name: '一单元', isCell: false, courseArr: [
      { id: 'rel1', courseId: 'newcourse1', name: '党员必修一', isRequired: true, myCourseProgress: 0, credit: '2', teachers: [{ name: '甲' }] },
      { id: 'rel2', courseId: 'newcourse2', name: '党员必修二', isRequired: true, myCourseProgress: 100, credit: '2', teachers: [{ name: '乙' }] },
      { id: 'rel3', courseId: 'newcourse3', name: '党员选修一', isRequired: false, myCourseProgress: 0, credit: '1', teachers: [{ name: '丙' }] },
    ] }],
  }, over) };
}

// ---------- P1：成功读到学时后，看板出现「党员专题」并实时刷新 ----------
{
  const box = { detail: detail() };
  const w = mkDom(PARTY_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  w.sessionStorage.setItem('lxq_party_flow_v1', JSON.stringify({ step: 'enter', id: PARTY_ID, t: Date.now() }));
  installFetch(w, [{ needle: 'get-online-class-detail', body: () => respond(box.detail) }]);
  w.eval(CODE);
  const L = w.__LXQ__;
  L.queue.hook = () => {};
  await wait(1400);
  const sr = w.document.getElementById('lxq-panel-host').shadowRoot;
  const partyBox = sr.querySelector('#credParty');
  ok('P1 看板出现「党员专题」一行', !!partyBox && partyBox.style.display !== 'none', partyBox && partyBox.style.display);
  ok('P2 学时显示 2.0 / 4.0 学时', sr.querySelector('#credPartyNum').textContent === '2.0 / 4.0 学时', sr.querySelector('#credPartyNum').textContent);
  ok('P3 进度显示 7.81%', sr.querySelector('#credPartyRate').textContent === '7.81%', sr.querySelector('#credPartyRate').textContent);
  ok('P4 门数显示 已完成 1 / 2 门', /已完成 1 \/ 2 门/.test(sr.querySelector('#credPartyAt').textContent), sr.querySelector('#credPartyAt').textContent);
  ok('P5 当前课程显示 党员必修一（0%）', sr.querySelector('#credPartyCur').textContent.indexOf('党员必修一（0%）') >= 0, sr.querySelector('#credPartyCur').textContent);
  ok('P6 折叠摘要带 党员专题 7.8%', sr.querySelector('#credBrief').textContent.indexOf('党员专题 7.8%') >= 0, sr.querySelector('#credBrief').textContent);
  ok('P7 进度条宽度 7.81%', sr.querySelector('#credPartyBar').style.width === '7.81%', sr.querySelector('#credPartyBar').style.width);
  const saved = JSON.parse(w.localStorage.getItem('lxq_party_stats_v1') || 'null');
  ok('P8 学时缓存已写入 lxq_party_stats_v1', !!saved && saved.reqTotal === 2 && saved.reqDone === 1 && Math.abs(saved.progress - 7.81) < 0.01 && !!saved.at, JSON.stringify(saved));

  await wait(4200);
  ok('P9 党员专题学习时状态栏带学时进度', sr.querySelector('#qstat').textContent.indexOf('党员专题 1/2 门 · 2.0/4.0 学时 · 7.81%') >= 0,
    sr.querySelector('#qstat').textContent);

  // 刷新：第二门也完成了 → 变 100%
  box.detail = detail({ myClassProgress: '100', completeCourseCredit: '32',
    courseList: [{ name: '一单元', courseArr: [
      { id: 'rel1', courseId: 'newcourse1', name: '党员必修一', isRequired: true, myCourseProgress: 100, credit: '2', teachers: [{ name: '甲' }] },
      { id: 'rel2', courseId: 'newcourse2', name: '党员必修二', isRequired: true, myCourseProgress: 100, credit: '2', teachers: [{ name: '乙' }] },
      { id: 'rel3', courseId: 'newcourse3', name: '党员选修一', isRequired: false, myCourseProgress: 0, credit: '1', teachers: [{ name: '丙' }] },
    ] }] });
  await L.party.refreshStats();
  await wait(200);
  ok('P10 刷新后 4.0 / 4.0 学时', sr.querySelector('#credPartyNum').textContent === '4.0 / 4.0 学时', sr.querySelector('#credPartyNum').textContent);
  ok('P11 刷新后 100.00%', sr.querySelector('#credPartyRate').textContent === '100.00%', sr.querySelector('#credPartyRate').textContent);
  ok('P12 刷新后 已完成 2 / 2 门', /已完成 2 \/ 2 门/.test(sr.querySelector('#credPartyAt').textContent), sr.querySelector('#credPartyAt').textContent);
  ok('P13 学完显示 必修已全部完成', sr.querySelector('#credPartyCur').textContent === '必修已全部完成', sr.querySelector('#credPartyCur').textContent);
  ok('P14 刷新后状态栏显示 已完成', sr.querySelector('#qstat').textContent.indexOf('党员专题 2/2 门 · 4.0/4.0 学时 · 100% · 已完成') >= 0,
    sr.querySelector('#qstat').textContent);
  ok('P15 刷新后折叠摘要 党员专题 100.0%', sr.querySelector('#credBrief').textContent.indexOf('党员专题 100.0%') >= 0, sr.querySelector('#credBrief').textContent);
  ok('P16 刷新有日志', L.logs().some((l) => /党员专题学习进度：已完成 2\/2 门/.test(l.msg)), '');

  // 换账号：旧账号的党员进度不能显示给别的 uid
  w.localStorage.setItem('userState', JSON.stringify({ year: 2026, token: { access_token: 't' }, userInfo: { id: 'u2', name: '别人' } }));
  ok('P17 换账号后旧党员进度不显示', L.party.statsLoad() === null, '');
  w.close();
}

// ---------- P2：没读到过学时（非党员/未开启）→ 看板不出现党员专题，也不主动请求 ----------
{
  const w = mkDom(LIST_URL);
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg()));
  installFetch(w, []);
  w.eval(CODE);
  await wait(1400);
  const sr = w.document.getElementById('lxq-panel-host').shadowRoot;
  ok('P18 没点过按钮时 党员专题块隐藏', sr.querySelector('#credParty').style.display === 'none', sr.querySelector('#credParty').style.display);
  ok('P19 没点过按钮时 折叠摘要没有党员专题', sr.querySelector('#credBrief').textContent.indexOf('党员专题') < 0, sr.querySelector('#credBrief').textContent);
  ok('P20 没点过按钮时不写党员学时缓存', !w.localStorage.getItem('lxq_party_stats_v1'), '');
  w.close();

  // 点了按钮但列表里找不到党员专题（非党员账号的情形）
  const w2 = mkDom(LIST_URL);
  w2.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(baseCfg({ partyMode: true })));
  w2.sessionStorage.setItem('lxq_party_flow_v1', JSON.stringify({ step: 'find', t: Date.now() }));
  installFetch(w2, [{ needle: 'get-class-list', body: { code: 200, data: [
    { id: 'f393fe4d4d1c4585926cf7abcc9296e4', name: '2026年度全区公务员（含参公人员）网络在线学习', classStatus: 1 },
  ] } }]);
  w2.eval(CODE);
  w2.__LXQ__.queue.hook = () => {};
  await wait(1400);
  const sr2 = w2.document.getElementById('lxq-panel-host').shadowRoot;
  ok('P21 找不到时不显示党员专题块', sr2.querySelector('#credParty').style.display === 'none', sr2.querySelector('#credParty').style.display);
  ok('P22 找不到时摘要仍只有两条', sr2.querySelector('#credBrief').textContent.indexOf('党员专题') < 0, sr2.querySelector('#credBrief').textContent);
  ok('P23 找不到时没有写党员学时缓存', !w2.localStorage.getItem('lxq_party_stats_v1'), '');
  ok('P24 找不到时按钮恢复为未开（partyMode=false）', w2.__LXQ__.config().partyMode === false, String(w2.__LXQ__.config().partyMode));
  w2.close();
}

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
