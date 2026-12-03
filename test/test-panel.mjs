// 面板可见性测试 —— 专治“装了脚本但看不到界面”
//   1) 非白名单站点：右下角必须有启动球
//   2) 点启动球能展开完整面板
//   3) 网址带 ?lxq=1 时直接展开面板
//   4) 手动关闭过本站的情况下不显示（尊重用户选择）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ok = (name, cond, extra = '') => checks.push({ name, pass: !!cond, extra });

function makeDom(url, seeds = {}, preEval = null) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><h1>随便一个页面</h1></body></html>', {
    url, runScripts: 'dangerously', pretendToBeVisual: true,
  });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 160, height: 40, top: 0, left: 0, right: 160, bottom: 40, x: 0, y: 0 });
  w.HTMLMediaElement.prototype.play = () => Promise.resolve();
  w.HTMLMediaElement.prototype.pause = () => {};
  w.HTMLMediaElement.prototype.load = () => {};
  Object.keys(seeds).forEach((k) => w.localStorage.setItem(k, seeds[k]));
  if (preEval) preEval(w);
  w.eval(CODE);
  return w;
}

const CFG = JSON.stringify({
  enabled: false, hosts: ['lianxinqiao'], autoplay: true, mute: true, rate: 1, lockRate: true,
  autoNext: true, killDialog: true, keepVisible: false, idleJitter: false,
  quizGuard: true, autoPickSingle: false, stallTimeout: 20, maxMinutes: 0, showPanel: true,
});

// ---------------- 1. 非白名单站点：有启动球、无面板 ----------------
const w1 = makeDom('http://some-unknown-site.example.com/index.html', { lxq_auto_config_v1: CFG });
await wait(900);
const launcher1 = w1.document.getElementById('lxq-launcher');
const panel1 = w1.document.getElementById('lxq-panel-host');
ok('非白名单站点也有启动球', !!launcher1, launcher1 ? '已渲染' : '缺失');
ok('非白名单站点默认不展开面板', !panel1, panel1 ? '意外展开了' : '未展开');

// ---------------- 2. 点启动球展开面板 ----------------
if (launcher1) {
  const btn = launcher1.shadowRoot.querySelector('.b');
  ok('启动球可点击', !!btn, btn ? btn.textContent : 'missing');
  btn.click();
  await wait(150);
}
const panel2 = w1.document.getElementById('lxq-panel-host');
ok('点击后展开完整面板', !!panel2, panel2 ? '已展开' : '未展开');
ok('面板里有主按钮（本站启用/开始）', !!(panel2 && panel2.shadowRoot.querySelector('#btnHost')), '');
ok('展开后启动球让位', launcher1 && launcher1.style.display === 'none', 'display=' + (launcher1 && launcher1.style.display));

// ---------------- 3. ?lxq=1 强制展开 ----------------
const w2 = makeDom('http://another.example.org/x?lxq=1', { lxq_auto_config_v1: CFG });
await wait(900);
ok('?lxq=1 直接展开面板', !!w2.document.getElementById('lxq-panel-host'), '');

// ---------------- 4. 旧的“永久关闭”记录会被自动解除（迁移） ----------------
const w3 = makeDom('http://closed.example.net/y', {
  lxq_auto_config_v1: CFG,
  lxq_auto_closed_hosts_v1: JSON.stringify(['closed.example.net']),
});
await wait(900);
const stillClosed = JSON.parse(w3.localStorage.getItem('lxq_auto_closed_hosts_v1') || '[]');
ok('旧永久关闭记录被自动解除', stillClosed.indexOf('closed.example.net') === -1, JSON.stringify(stillClosed));
ok('解除后启动球恢复显示', !!w3.document.getElementById('lxq-launcher'), '');

// ---------------- 4b. ?lxq=0 才是真正的永久隐藏 ----------------
const w3b = makeDom('http://closed.example.net/y?lxq=0', {
  lxq_auto_config_v1: CFG,
});
await wait(900);
const perm = JSON.parse(w3b.localStorage.getItem('lxq_auto_closed_hosts_v1') || '[]');
ok('?lxq=0 写入永久隐藏', perm.indexOf('closed.example.net') !== -1, JSON.stringify(perm));
ok('永久隐藏时不显示启动球', !w3b.document.getElementById('lxq-launcher'), '');

// ---------------- 5. 控制台接口能手动唤起 ----------------
const w4 = makeDom('http://manual.example.cn/z', { lxq_auto_config_v1: CFG });
await wait(900);
const r = w4.__LXQ__ ? w4.__LXQ__.panel() : null;
ok('__LXQ__.panel() 可手动唤起', r === 'shown' && !!w4.document.getElementById('lxq-panel-host'), 'return=' + r);

// ---------------- 6. 诊断浮层 ----------------
const w6 = makeDom('http://diag.example.cn/p?lxq=diag=1', { lxq_auto_config_v1: CFG });
await wait(900);
const diag = w6.document.getElementById('lxq-diag');
ok('?lxq=diag=1 生成诊断浮层', !!diag, diag ? '有' : '无');
ok('诊断浮层带版本号与站点信息',
  !!diag && /v\d+\.\d+\.\d+/.test(diag.textContent) && diag.textContent.indexOf('diag.example.cn') !== -1,
  diag ? diag.textContent.split('\n')[0] : '');

// ---------------- 7. IE 兼容模式：直接给结论，不挂任何 UI ----------------
const w7 = makeDom('http://ie.example.cn/p', { lxq_auto_config_v1: CFG }, (w) => {
  w.document.documentMode = 11;   // 模拟 IE 内核
});
await wait(900);
ok('IE 兼容模式下不挂载任何界面',
  !w7.document.getElementById('lxq-launcher') && !w7.document.getElementById('lxq-panel-host'), '');

let fail = 0;
for (const c of checks) {
  console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : ''));
  if (!c.pass) fail++;
}
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
