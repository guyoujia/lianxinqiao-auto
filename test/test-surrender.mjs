// 倍速投降：只要被平台纠正一次，立刻停止抢夺（避免每拉一次弹一次窗）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise(r => setTimeout(r, ms));
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

function makeDom(extraHtml) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${extraHtml || ''}<video id="v" src="/x.mp4"></video></body></html>`,
    { url: 'http://wlxy.nmgdj.gov.cn/detail/abc', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 300, height: 200, top: 0, left: 0, right: 300, bottom: 200, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  const v = w.document.getElementById('v');
  Object.defineProperty(v, 'duration', { get: () => 600, configurable: true });
  Object.defineProperty(v, 'currentTime', { get: () => 10, set: () => {}, configurable: true });
  Object.defineProperty(v, 'paused', { value: true, configurable: true, writable: true });
  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
    enabled: true, hosts: ['nmgdj.gov.cn'], autoplay: true, mute: true, rate: 3, lockRate: true,
    autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
    quizGuard: true, autoPickSingle: false, stallTimeout: 30, maxMinutes: 0, showPanel: false,
  }));
  w.eval(CODE);
  return { w, v };
}

// ---------- 1. 初始化阶段的回写要静默纠回，不算“被纠正” ----------
const { w, v } = makeDom('');
await wait(1100);
ok('初始按 3x 播放', Math.abs(v.playbackRate - 3) < 0.05, 'rate=' + v.playbackRate);

v.playbackRate = 1;               // 播放器初始化重置
await wait(80);
ok('初始化回写被静默纠回（不投降）',
  Math.abs(v.playbackRate - 3) < 0.05 && w.__LXQ__.config().lockRate === true,
  'rate=' + v.playbackRate + ' lockRate=' + w.__LXQ__.config().lockRate);

// ---------- 2. 真正播放中反复被改回 → 3 次之后才投降 ----------
// 模拟“已经在正常播放”（本节位置 > 20 秒、已有缓冲数据）
Object.defineProperty(v, 'currentTime', { get: () => 120, configurable: true });
Object.defineProperty(v, 'readyState', { get: () => 4, configurable: true });
await wait(12500);                 // 越过 12 秒初始化宽限期
v.playbackRate = 1;  await wait(60);          // 第 1 次
v.playbackRate = 1;  await wait(60);          // 第 2 次
await wait(60);
ok('前两次仍坚持 2x/3x（不轻易投降）', w.__LXQ__.config().lockRate === true,
  'lockRate=' + w.__LXQ__.config().lockRate);
v.playbackRate = 1;  await wait(120);         // 第 3 次 → 投降
ok('连续三次被改回才投降', Math.abs(v.playbackRate - 1) < 0.05, 'rate=' + v.playbackRate);
ok('倍速锁自动关闭', w.__LXQ__.config().lockRate === false, 'lockRate=' + w.__LXQ__.config().lockRate);
ok('配置倍速降为 1', Number(w.__LXQ__.config().rate) === 1, 'rate=' + w.__LXQ__.config().rate);

// 投降后不再有任何“拉锯”：连续写 1x 也不会被改回 3x
for (let i = 0; i < 5; i++) { v.playbackRate = 1; await wait(20); }
await wait(100);
ok('投降后不再拉锯（无额外弹窗诱因）', Math.abs(v.playbackRate - 1) < 0.05, 'rate=' + v.playbackRate);

// 没有冷却：用户想再试，手动设倍速立刻生效
w.__LXQ__.set({ rate: 3, lockRate: true });
await wait(1400);   // 等引擎下一拍应用倍速
ok('无冷却：手动再设 3x 立即生效',
  Math.abs(v.playbackRate - 3) < 0.05 && Number(w.__LXQ__.config().rate) === 3,
  'rate=' + v.playbackRate + ' cfg=' + w.__LXQ__.config().rate);

// ---------- 3. 弹窗提示“正常倍速” → 立即投降 ----------
const t2 = makeDom('<div role="alert" class="el-message">请使用正常倍速播放视频</div>');
await wait(1500);
ok('检测到提示即投降', Number(t2.w.__LXQ__.config().rate) === 1 && t2.w.__LXQ__.config().lockRate === false,
  'rate=' + t2.w.__LXQ__.config().rate + ' lockRate=' + t2.w.__LXQ__.config().lockRate);

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
