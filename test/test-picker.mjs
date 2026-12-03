// 点选采集：模拟用户点击课程卡片，验证抓到了结构与属性
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(__dirname, '..', 'lianxinqiao.user.js'), 'utf8');
const checks = [];
const ok = (n, c, e = '') => checks.push({ name: n, pass: !!c, extra: e });

const dom = new JSDOM(`<!DOCTYPE html><html><body>
  <div class="list">
    <div class="course-card" data-id="cmJsg7qlp00115b3eh5ju83ic" data-class-id="f393fe4d4d1c4585926cf7">
      <div class="cover"><img src="c.png" alt=""></div>
      <div class="info">
        <div class="course-name" style="font-size:20px">学习贯彻习近平法治思想 完善中国特色社会主义法治体系</div>
        <div class="status" style="font-size:15px">未学习</div>
      </div>
    </div>
  </div>
</body></html>`, { url: 'http://xy.nmgdj.gov.cn/home', runScripts: 'dangerously', pretendToBeVisual: true });

const w = dom.window;
w.Element.prototype.getBoundingClientRect = () => ({ width: 220, height: 320, top: 0, left: 0, right: 220, bottom: 320, x: 0, y: 0 });
w.HTMLMediaElement.prototype.play = () => Promise.resolve();
w.HTMLMediaElement.prototype.pause = () => {};
w.HTMLMediaElement.prototype.load = () => {};
w.localStorage.setItem('lxq_auto_config_v1', JSON.stringify({
  enabled: false, hosts: ['nmgdj.gov.cn'], showPanel: false, autoplay: true, mute: true,
  rate: 1, lockRate: true, autoNext: true, killDialog: true,
  keepVisible: false, idleJitter: false, quizGuard: true, autoPickSingle: false,
  stallTimeout: 20, maxMinutes: 0,
}));
w.eval(CODE);

ok('picker 接口存在', typeof w.__LXQ__.pick === 'function', typeof w.__LXQ__.pick);
w.__LXQ__.pick();

// 模拟用户点在课程标题上
const titleEl = w.document.querySelector('.course-name');
titleEl.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true }));

const res = w.__LXQ__.pickResult();
ok('抓到了结构链', Array.isArray(res) && res.length >= 3, '层数=' + (res ? res.length : 0));
const joined = JSON.stringify(res || []);
ok('抓到 data-id', joined.indexOf('cmJsg7qlp00115b3eh5ju83ic') !== -1, '');
ok('抓到 data-class-id', joined.indexOf('f393fe4d4d1c4585926cf7') !== -1, '');
ok('抓到标题文本', joined.indexOf('学习贯彻习近平法治思想') !== -1, '');
ok('点选后自动退出点选模式', w.__LXQ__.pickResult() && w.__LXQ__.pickerActive !== true, '');

let fail = 0;
for (const c of checks) { console.log((c.pass ? '✓' : '✗') + ' ' + c.name + (c.extra ? '  [' + c.extra + ']' : '')); if (!c.pass) fail++; }
console.log('\n结果：' + (checks.length - fail) + '/' + checks.length + ' 通过');
process.exit(fail ? 1 : 0);
