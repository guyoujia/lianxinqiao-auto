// 冒烟测试：用 jsdom 造一个假课程页，验证四条主链路
//   1) 自动播放 + 静音 + 倍速纠正
//   2) 弹窗自动确认（"继续学习" 类按钮被点）
//   3) 随堂测拦截（判断题弹窗不被误点）
//   4) 片尾自动进入下一节
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');

const HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>模拟课程</title></head><body>
  <h2 id="title">第一章 第一节</h2>
  <video id="vid" src="/mock.mp4"></video>

  <div class="el-message-box" id="dlg1">
    <div class="el-message-box__content">你已连续观看 20 分钟，是否继续学习？</div>
    <button id="ok1">继续学习</button>
    <button id="cancel1">退出</button>
  </div>

  <div class="el-dialog" id="dlg2">
    <div class="el-dialog__body">随堂练习 —— 判断题：网络安全管理规定只适用于管理员。（　）</div>
    <button id="ok2">确定</button>
  </div>

  <div class="toolbar">
    <button id="nextBtn">下一节</button>
  </div>

  <script>
    window.__hit = { next: 0, ok1: 0, ok2: 0 };
    document.getElementById('nextBtn').onclick = () => { window.__hit.next++; };
    document.getElementById('ok1').onclick = () => { window.__hit.ok1++; };
    document.getElementById('ok2').onclick = () => { window.__hit.ok2++; };
  </script>
</body></html>`;

const dom = new JSDOM(HTML, {
  url: 'http://127.0.0.1:8000/course/play?id=42',
  runScripts: 'dangerously',
  pretendToBeVisual: true,
});
const w = dom.window;

// --- 环境补齐：jsdom 没有真实布局与媒体播放 ---
w.Element.prototype.getBoundingClientRect = function () {
  return { width: 160, height: 80, top: 10, left: 10, right: 170, bottom: 90, x: 10, y: 10 };
};

let playCalls = 0;
w.HTMLMediaElement.prototype.play = function () {
  playCalls++;
  Object.defineProperty(this, 'paused', { value: false, configurable: true, writable: true });
  return Promise.resolve();
};
w.HTMLMediaElement.prototype.pause = function () {
  Object.defineProperty(this, 'paused', { value: true, configurable: true, writable: true });
};
w.HTMLMediaElement.prototype.load = function () {};

const vid = w.document.getElementById('vid');
let cur = 599;
Object.defineProperty(vid, 'duration', { get: () => 600, configurable: true });
Object.defineProperty(vid, 'currentTime', { get: () => cur, set: (v) => { cur = v; }, configurable: true });
Object.defineProperty(vid, 'paused', { value: true, configurable: true, writable: true });
Object.defineProperty(vid, 'ended', { value: false, configurable: true, writable: true });

// --- 预置配置 ---
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: true,
  hosts: ['127.0.0.1'],
  autoplay: true,
  mute: true,
  rate: 1.5,
  autoNext: true,
  killDialog: true,
  keepVisible: true,
  idleJitter: false,
  quizGuard: true,
  autoPickSingle: false,
  stallTimeout: 20,
  maxMinutes: 0,
  showPanel: true,
}));

// --- 注入脚本 ---
w.eval(CODE);

await new Promise((r) => setTimeout(r, 2200));

const hit = w.__hit;
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

ok('脚本挂载 window.__LXQ__', !!w.__LXQ__, w.__LXQ__ ? 'v' + w.__LXQ__.version : 'undefined');
ok('自动播放被触发', playCalls >= 1, 'play() 调用 ' + playCalls + ' 次');
ok('静音生效', vid.muted === true, 'muted=' + vid.muted);
ok('倍速纠正到 1.5', Math.abs(vid.playbackRate - 1.5) < 0.01, 'playbackRate=' + vid.playbackRate);
ok('确认弹窗被自动点击', hit.ok1 >= 1, 'ok1 命中 ' + hit.ok1);
ok('随堂测未被误点', hit.ok2 === 0, 'ok2 命中 ' + hit.ok2);
// 夹具没有章节列表：此时"点下一节按钮"或"判定本课结束并回清单"都是正确行为；
// 关键是必须主动推进，不能停在片尾不动
const returned = !!w.sessionStorage.getItem('lxq_return_v1');
ok('片尾主动推进（下一节 或 回清单）', hit.next >= 1 || returned,
  'next 命中 ' + hit.next + '，回清单=' + returned);
ok('控制面板已渲染', !!w.document.getElementById('lxq-panel-host'), '');
const cfg = w.__LXQ__ ? w.__LXQ__.config() : {};
ok('配置可回读', cfg.enabled === true && Number(cfg.rate) === 1.5, JSON.stringify({ enabled: cfg.enabled, rate: cfg.rate }));

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
