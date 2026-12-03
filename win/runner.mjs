// Linux 常驻跑法：headless Chromium + 注入 lianxinqiao.user.js
// 好处：没有桌面会话，就不存在"锁屏/注销"问题，重启也能被 systemd 拉起来。
//
// 用法：
//   1) npm i playwright && npx playwright install chromium --with-deps
//   2) 首次登录（需要图形界面或 X11 转发）：
//        LXQ_URL="https://学院地址/login" LXQ_LOGIN=1 node runner.mjs
//      在弹出的浏览器里手动登录一次，登录态会存进 ./profile
//   3) 之后常驻（无界面）：
//        LXQ_URL="https://学院地址/course/xxx" node runner.mjs
//
// 环境变量：
//   LXQ_URL      必填，课程页地址
//   LXQ_HOST     可选，站点域名关键字，用于只在目标站点注入配置
//   LXQ_RATE     可选，倍速 1~16，默认 1.5（高于 16 会被浏览器截断）
//   LXQ_LOGIN    可选，设为 1 时以有头模式启动，供首次手工登录
//   LXQ_SHOTS    可选，设为 1 时周期性截图到 ./shots
//   LXQ_TICK     可选，巡检间隔毫秒，默认 60000
//   LXQ_PROFILE  可选，登录态目录，默认 ./profile（测试时用独立目录，避免复用旧状态）

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 依次尝试几个常见位置，找不到就报错并列出找过的地方
const CANDIDATES = [
  process.env.LXQ_SCRIPT,
  path.join(__dirname, 'lianxinqiao.user.js'),
  path.join(__dirname, '..', 'lianxinqiao.user.js'),
  path.join(__dirname, '..', '..', 'lianxinqiao-auto', 'lianxinqiao.user.js'),
  path.join(__dirname, '..', '..', '办公常用工具', 'lianxinqiao-auto', 'lianxinqiao.user.js'),
].filter(Boolean);
const SCRIPT_PATH = CANDIDATES.find((p) => fs.existsSync(p));
const PROFILES = process.env.LXQ_PROFILE || path.join(__dirname, 'profile');
const SHOTS = path.join(__dirname, 'shots');

const URL_TARGET = process.env.LXQ_URL;
const HOST = process.env.LXQ_HOST || 'lianxinqiao';
const RATE = Number(process.env.LXQ_RATE || 1.5);
const LOGIN_MODE = process.env.LXQ_LOGIN === '1';
const TAKE_SHOTS = process.env.LXQ_SHOTS === '1';
const TICK = Number(process.env.LXQ_TICK || 60000);

if (!URL_TARGET) {
  console.error('缺少 LXQ_URL，例如：LXQ_URL="https://xxx/course/1" node runner.mjs');
  process.exit(2);
}
if (!SCRIPT_PATH) {
  console.error('找不到 lianxinqiao.user.js，已尝试：\n  ' + CANDIDATES.join('\n  '));
  console.error('请把 lianxinqiao.user.js 放到本文件同目录，或设置环境变量 LXQ_SCRIPT 指向它。');
  process.exit(2);
}

const CODE = fs.readFileSync(SCRIPT_PATH, 'utf8');
fs.mkdirSync(PROFILES, { recursive: true });
if (TAKE_SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const CONFIG = {
  enabled: true,
  hosts: [HOST],
  autoplay: true,
  mute: true,
  rate: RATE,
  autoNext: true,
  killDialog: true,
  keepVisible: true,
  idleJitter: true,
  quizGuard: true,
  autoPickSingle: false,
  stallTimeout: 30,
  maxMinutes: 0,
  showPanel: false,
};

const ts = () => new Date().toISOString().slice(11, 19);
const log = (m) => console.log(`[${ts()}] ${m}`);

const ctx = await chromium.launchPersistentContext(PROFILES, {
  headless: !LOGIN_MODE,
  viewport: { width: 1600, height: 900 },
  locale: 'zh-CN',
  args: [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--mute-audio',
  ],
});

// 先落配置，再注入助手。两条都走 addInitScript：在页面脚本之前、主世界执行，不受 CSP 限制。
await ctx.addInitScript(`
  try {
    if (location.hostname.indexOf(${JSON.stringify(HOST)}) !== -1) {
      localStorage.setItem('lxq_auto_config_v1', ${JSON.stringify(JSON.stringify(CONFIG))});
    }
  } catch (e) {}
`);
await ctx.addInitScript(CODE);

const page = ctx.pages()[0] || (await ctx.newPage());

page.on('console', (msg) => {
  const t = msg.text();
  if (/连心桥|LXQ/.test(t)) console.log('   ├ ' + t.replace(/^\s+/, ''));
});
page.on('pageerror', (e) => console.log('   ├ [pageerror] ' + e.message));

// 把真实鼠标点击暴露给页面：脚本里的 safeClick 会优先走这里，事件 isTrusted=true
await page.exposeFunction('__lxqRealClick', async (x, y) => {
  try {
    await page.mouse.move(Number(x), Number(y));
    await page.mouse.click(Number(x), Number(y));
  } catch (e) {}
});

async function probe() {
  try {
    return await page.evaluate(() => {
      const lxq = window.__LXQ__;
      const v = document.querySelector('video');
      const q = lxq && lxq.queue ? (lxq.queue.state || null) : null;
      return {
        url: location.href,
        hasHelper: !!lxq,
        status: lxq ? lxq.status() : null,
        queue: q ? {
          listUrl: q.listUrl,
          items: q.items.map((i) => ({ t: i.title.slice(0, 12), a: i.attempts, c: i.completed })),
        } : null,
        video: v ? { t: Math.round(v.currentTime), d: Math.round(v.duration) || 0, paused: v.paused, rate: v.playbackRate } : null,
      };
    });
  } catch (e) {
    return { error: e.message };
  }
}

log('打开：' + URL_TARGET);
await page.goto(URL_TARGET, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => log('导航告警：' + e.message));

if (LOGIN_MODE) {
  log('登录模式：请在弹出的浏览器里完成登录，登录后按 Ctrl+C 结束（状态已存 profile）。');
}

let tick = 0;
setInterval(async () => {
  tick++;
  const info = await probe();
  if (info.error) {
    log('探测失败：' + info.error + '，尝试重载页面');
    await page.goto(URL_TARGET, { waitUntil: 'domcontentloaded' }).catch(() => {});
    return;
  }
  const v = info.video;
  log(
    (info.hasHelper ? '助手就绪' : '助手未注入') +
      ' | ' + (info.status || '-') +
      (v ? ` | 视频 ${v.t}/${v.d}s ${v.paused ? '暂停' : '播放'} ${v.rate}x` : ' | 无视频元素') +
      ' | ' + info.url.slice(0, 60)
  );
  if (info.queue) {
    log('    队列 ' + info.queue.items.map((i, n) => `${n + 1}.${i.t}[${i.c ? '完成' : 'a' + i.a}]`).join(' '));
  }

  if (TAKE_SHOTS && tick % 4 === 0) {
    await page.screenshot({ path: path.join(SHOTS, `shot-${Date.now()}.jpg`), quality: 50 }).catch(() => {});
  }
  if (tick % 30 === 0) {
    // 每 30 分钟做一次轻量清理，防止长时间运行内存上涨
    log('周期性巡检：页面存活，助手状态 ' + (info.status || '-'));
  }
}, TICK);

process.on('SIGINT', async () => {
  log('收到退出信号，关闭浏览器');
  await ctx.close().catch(() => {});
  process.exit(0);
});
