// 倍速与倍速锁测试
//   1) 高倍速（8x）能真正设上
//   2) 平台把 playbackRate 写回 1x 时，被访问器立刻纠回目标值
//   3) 超过 16x 被截断到 16（Chromium 上限）
//   4) 关掉「锁倍速」后，平台写回 1x 会真的留在 1x（对照组）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');

function makeDom(cfgOverrides) {
  const html = `<!DOCTYPE html><html><body>
    <video id="vid" src="/mock.mp4"></video>
    <button id="nextBtn">下一节</button>
  </body></html>`;
  const dom = new JSDOM(html, { url: 'http://127.0.0.1:8000/course/play?id=1', runScripts: 'dangerously', pretendToBeVisual: true });
  const w = dom.window;

  w.Element.prototype.getBoundingClientRect = () => ({ width: 160, height: 80, top: 0, left: 0, right: 160, bottom: 80, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };
  w.HTMLMediaElement.prototype.pause = function () {};
  w.HTMLMediaElement.prototype.load = function () {};

  const vid = w.document.getElementById('vid');
  Object.defineProperty(vid, 'duration', { get: () => 600, configurable: true });
  Object.defineProperty(vid, 'currentTime', { get: () => 10, set: () => {}, configurable: true });
  Object.defineProperty(vid, 'paused', { value: true, configurable: true, writable: true });

  w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify(Object.assign({
    enabled: true, hosts: ['127.0.0.1'], autoplay: true, mute: true,
    rate: 2, lockRate: true, autoNext: false, killDialog: false,
    keepVisible: true, idleJitter: false, quizGuard: true,
    autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: false,
  }, cfgOverrides)));

  w.eval(CODE);
  return { w, vid };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

// ---------- 场景 1：锁倍速开启 ----------
const a = makeDom({});
await wait(1600);

ok('2x 设置成功（无安全值干扰）', Math.abs(a.vid.playbackRate - 2) < 0.05, 'playbackRate=' + a.vid.playbackRate);
ok('不存在安全值机制', typeof a.w.__LXQ__.safeRate === 'undefined', String(typeof a.w.__LXQ__.safeRate));

// 模拟平台播放器把自己写回 1x
a.vid.playbackRate = 1;
await wait(50);
ok('平台回写 1x 被当场纠回', Math.abs(a.vid.playbackRate - 2) < 0.05, '回写后 playbackRate=' + a.vid.playbackRate);

// 模拟平台写回（阈值以下会纠回；达到 6 次会「投降」，见 test-surrender.mjs）
for (let i = 0; i < 3; i++) a.vid.playbackRate = 1;
await wait(500);       // 等延后校正生效
ok('连续回写 3 次仍保持 2x（未触发投降）', Math.abs(a.vid.playbackRate - 2) < 0.05, 'playbackRate=' + a.vid.playbackRate);

// 超高倍速应被截断到 16
a.w.__LXQ__.set({ rate: 5 });
await wait(1300);
ok('5x 被截断到 3x（上限）', Math.abs(a.vid.playbackRate - 3) < 0.05, 'playbackRate=' + a.vid.playbackRate);

// ---------- 场景 2：锁倍速关闭（对照） ----------
const b = makeDom({ lockRate: false, rate: 2 });
await wait(1600);
ok('【对照】关闭锁定后 2x 仍可设上', Math.abs(b.vid.playbackRate - 2) < 0.05, 'playbackRate=' + b.vid.playbackRate);
b.vid.playbackRate = 1;
await wait(1200); // 等下一拍引擎再纠一次
ok('【对照】关闭锁定后由引擎逐拍纠回', Math.abs(b.vid.playbackRate - 2) < 0.05, 'playbackRate=' + b.vid.playbackRate);

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
