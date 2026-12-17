/* eslint-disable */
// ==UserScript==
// @name         连心桥 · 网络学院 自动学习助手
// @namespace    lxq.auto.learn
// @version      1.23.1
// @description  登录后自动播放课程、最高 16x 倍速并锁定（平台改不动）、自动切换下一节、自动确认「继续学习」弹窗、卡顿自动恢复、进度接口留痕。支持 Tampermonkey 与 Chrome 扩展两种装法。
// @author       YG
// @match        *://*/*
// @updateURL    https://raw.githubusercontent.com/guyoujia/lianxinqiao-auto/main/lianxinqiao.user.js
// @downloadURL  https://raw.githubusercontent.com/guyoujia/lianxinqiao-auto/main/lianxinqiao.user.js
// @run-at       document-start
// @grant        unsafeWindow
// @note         带 grant 才能用沙箱注入，政务站点的 CSP 拦不住；页面级功能走 unsafeWindow
// ==/UserScript==

/*
 * 结构说明（便于二次适配）：
 *   1. Config   —— 配置读写（localStorage + chrome.storage.local 双写）
 *   2. Video    —— 跨 iframe 查找 <video>、点击播放遮罩
 *   3. Engine   —— 1 秒节拍：播放/静音/倍速/卡死恢复/播放结束钩子
 *   4. Navigator—— 找「下一节」「继续学习」、课程目录里挑未完成课
 *   5. Dialog   —— 弹窗自动确认，随堂测拦截（不猜答案，防止答错锁死）
 *   6. Guard    —— 页面可见性伪装 + 输入活动保活
 *   7. Net      —— 进度/心跳接口留痕，导出诊断用
 *   8. Panel    —— 右上角控制面板（Shadow DOM，防样式污染）
 *
 * 适配新平台：只需要改 SELECTORS 里的关键字与 Video.find 的兜底逻辑。
 */

(function () {
  'use strict';

  // 带 grant 时脚本跑在沙箱里，unsafeWindow 才是页面真正的 window
  var PAGE = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  if (PAGE.__LXQ_HOOK__) return;
  PAGE.__LXQ_HOOK__ = '1.23.1';

  // 无条件打一行：控制台看到它就说明脚本执行了
  try {
    console.log('%c[连心桥] v1.23.1 脚本已执行 @ ' + location.href,
      'color:#2f7ad0;font-weight:bold;font-size:13px');
  } catch (e) {}

  // IE 内核下扩展根本注入不进来；万一进来了（比如手工内联），直接给出明确提示
  if (document.documentMode) {
    try {
      console.error('[连心桥] 当前页面是 IE 兼容模式（documentMode=' + document.documentMode +
        '），浏览器扩展无法正常工作。请把 360/QQ 浏览器切到「极速模式」后刷新。');
    } catch (e) {}
    return;
  }

  // 老内核兜底：Object.assign 与 NodeList.forEach
  if (!Object.assign) {
    Object.assign = function (t) {
      for (var i = 1; i < arguments.length; i++) {
        var src = arguments[i];
        if (!src) continue;
        for (var k in src) { if (Object.prototype.hasOwnProperty.call(src, k)) t[k] = src[k]; }
      }
      return t;
    };
  }
  function each(list, fn) {
    if (!list) return;
    for (var i = 0; i < list.length; i++) fn(list[i], i);
  }

  var VERSION = '1.23.1';
  var CFG_KEY = 'lxq_auto_config_v1';
  var DONE_KEY = 'lxq_auto_done_v1';
  var CLOSED_KEY = 'lxq_auto_closed_hosts_v1';
  var RELOAD_KEY = 'lxq_auto_reload_guard_v1';
  var IS_TOP = (function () { try { return window.top === window.self; } catch (e) { return false; } })();
  var FRAME_ID = Math.random().toString(36).slice(2, 8);

  /* ------------------------------------------------------------------ *
   * 可调关键字：平台改版后基本只动这里
   * ------------------------------------------------------------------ */
  var SELECTORS = {
    // 「下一节」类按钮文字
    nextWords: ['下一节', '下一章', '下一课', '下一讲', '下一集', '下一节课程', '下一个'],
    // 课程目录里进入学习的按钮文字
    enterWords: ['继续学习', '继续观看', '开始学习', '去学习', '立即学习', '进入学习', '开始听课'],
    // 弹窗确认按钮文字
    okWords: ['继续学习', '继续观看', '我知道了', '知道了', '确定', '确 定', '好的', '继续', '我知道了。', '是'],
    // 播放器遮罩层
    playOverlay: [
      '.vjs-big-play-button', '.prism-big-play-btn', '.xgplayer-start', '.dplayer-play-icon',
      '.dplayer-video-wrap .dplayer-icons-play', '.cyberplayer-play', '.ckplayer-play',
      '[class*="big-play"]', '[class*="bigPlay"]', '[class*="play-btn"]', '[class*="playBtn"]',
      '[class*="video-play"]', 'button[aria-label*="播放"]'
    ],
    // 弹窗容器
    dialog: [
      '.el-message-box', '.el-dialog__wrapper', '.el-dialog', '.layui-layer', '.layui-layer-dialog',
      '.ant-modal', '.ivu-modal', '[role="dialog"]', '.modal', '.modal-dialog', '.popup-dialog',
      '.dialog-box', '.van-dialog', '.weui-dialog', '.toast-dialog', '.confirm-box'
    ],
    // 疑似随堂测/弹题
    quizHint: /单选|多选|判断|请选择|请作答|随堂|试题|答题|考核|小测|练习|考试/,
    // 课程条目容器（用于判断点击对象是“课”而不是随便一个“学习”字样）
    courseBox: '[class*="course"], [class*="lesson"], [class*="chapter"], [class*="catalog"], [class*="period"], [class*="section"], li'
  };

  /* ------------------------------------------------------------------ *
   * 事件总线
   * ------------------------------------------------------------------ */
  var Bus = {
    m: {},
    on: function (k, f) { (this.m[k] = this.m[k] || []).push(f); },
    emit: function (k, v) {
      var arr = this.m[k] || [];
      for (var i = 0; i < arr.length; i++) { try { arr[i](v); } catch (e) {} }
    }
  };

  /* A1：日志持久化
   * sessionStorage 生命周期 = 标签页：切页/刷新保留，关标签页才清空。
   * 用 tab 标识区分“本标签页”与“继承来的副本”，避免新标签页显示别人的历史。 */
  var LogStore = {
    KEY: 'lxq_log_v1',
    TAB_KEY: 'lxq_tab_v1',
    MAX: 300,
    _t: 0,
    _buf: [],
    tab: function () {
      var id = '';
      try { id = sessionStorage.getItem(this.TAB_KEY) || ''; } catch (e) {}
      if (!id) {
        id = Math.random().toString(36).slice(2, 8);
        try { sessionStorage.setItem(this.TAB_KEY, id); } catch (e) {}
      }
      return id;
    },
    load: function (onlyMine) {
      try {
        var raw = JSON.parse(sessionStorage.getItem(this.KEY) || 'null');
        if (!raw || !raw.entries) return [];
        if (onlyMine && raw.tab && raw.tab !== this.tab()) return [];   // 别的标签页的副本，丢弃
        return raw.entries || [];
      } catch (e) { return []; }
    },
    save: function (entries, tab) {
      try {
        sessionStorage.setItem(this.KEY, JSON.stringify({ tab: tab, entries: entries.slice(-this.MAX) }));
      } catch (e) {}
    },
    append: function (e) {
      this._buf.push({ t: e.t, level: e.level, msg: e.msg, p: pageTag() });
      var now = Date.now();
      if (now - this._t < 500) return;
      this._t = now;
      var all = this.load(false).concat(this._buf);
      this._buf = [];
      this.save(all, this.tab());
    }
  };

  function pageTag() {
    try {
      var pa = location.pathname || '';
      if (/\/detail\//.test(pa)) return '课程';
      if (/\/special\//.test(pa)) return '清单';
      return '其他';
    } catch (e) { return ''; }
  }

  var LOGS = [];
  var Logger = {
    push: function (level, msg) {
      var e = { t: Date.now(), level: level, msg: String(msg) };
      LOGS.push(e);
      if (LOGS.length > 400) LOGS.shift();
      try { LogStore.append(e); } catch (e2) {}
      if (level !== 'dbg') {
        var fn = level === 'err' ? console.error : level === 'warn' ? console.warn : console.log;
        try { fn('%c[连心桥]', 'color:#4ea1ff;font-weight:600', msg); } catch (e2) {}
      }
      Bus.emit('log', e);
    },
    info: function (m) { this.push('info', m); },
    ok: function (m) { this.push('ok', m); },
    warn: function (m) { this.push('warn', m); },
    err: function (m) { this.push('err', m); },
    dbg: function (m) { this.push('dbg', m); }
  };

  /* ------------------------------------------------------------------ *
   * 配置
   * ------------------------------------------------------------------ */
  var DEFAULTS = {
    enabled: false,
    hosts: ['lianxinqiao', 'nmgy.gov.cn', 'nmgdj.gov.cn', 'nmgdj.com.cn', 'nmgtvu.cn', 'nmgdx.gov.cn', 'localhost', '127.0.0.1'],
    autoplay: true,
    mute: true,
    rate: 2,                              // 默认 2x
    lockRate: true,
    autoNext: true,
    autoOpt: true,
    autoSelf: true,      // 必修+选修完成后自动学精品课程（网络自学）
    selfTarget: 50,      // 网络自学目标学时
    selfMaxCourses: 60,  // 最多学多少门，防止无限循环
    killDialog: true,
    keepVisible: true,
    idleJitter: true,
    quizGuard: true,
    autoPickSingle: false,
    stallTimeout: 20,
    maxMinutes: 0,
    showPanel: true,
    partyMode: false     // 党员专题学习模式：默认关闭，点面板「党员专题学习」才打开
  };

  /* 单实例守卫：
   * 同一个页面只允许一份脚本运行。多份同时跑（Tampermonkey + 扩展、或重复注入）
   * 会互相抢面板、互相判定"面板丢失"，进而触发刷新风暴。
   */
  var SECONDARY = false;
  try {
    var REG_KEY = '__LXQ_INSTANCES__';
    var reg = window[REG_KEY];
    if (!reg || typeof reg !== 'object') { reg = { list: [] }; window[REG_KEY] = reg; }
    var nowI = Date.now();
    reg.list = (reg.list || []).filter(function (x) { return x && nowI - x.at < 12000; });
    if (reg.list.length) {
      SECONDARY = true;
    } else {
      var me = { at: nowI };
      reg.list.push(me);
      setInterval(function () { me.at = Date.now(); }, 5000);
    }
  } catch (e) {}

  if (SECONDARY) {
    try { console.log('[连心桥] 检测到本页已有实例在运行，本份脚本转为静默（不挂面板、不操作页面）'); } catch (e) {}
    return;
  }

  var Config = {
    _c: null,
    all: function () {
      if (!this._c) {
        var disk = {};
        try { disk = JSON.parse(localStorage.getItem(CFG_KEY) || '{}') || {}; } catch (e) { disk = {}; }
        this._c = Object.assign({}, DEFAULTS, disk);
      }
      return this._c;
    },
    get: function (k) { return this.all()[k]; },
    patch: function (p) {
      Object.assign(this.all(), p || {});
      this.persist();
      Bus.emit('config', this.all());
      return this.all();
    },
    persist: function () {
      var data = this.all();
      try { localStorage.setItem(CFG_KEY, JSON.stringify(data)); } catch (e) {}
      try {
        if (window.chrome && chrome.storage && chrome.storage.local) chrome.storage.local.set({ 'lxq_auto_config_v1': data });
      } catch (e) {}
    }
  };

  function hostAllowed() {
    var h = location.hostname || '';
    var list = Config.get('hosts') || [];
    for (var i = 0; i < list.length; i++) { if (list[i] && h.indexOf(list[i]) !== -1) return true; }
    return false;
  }

  /* 扩展模式：读远端配置 + 监听 popup 下发 */
  try {
    if (window.chrome && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(CFG_KEY, function (o) {
        var remote = o && o[CFG_KEY];
        if (remote) { Object.assign(Config.all(), remote); Bus.emit('config', Config.all()); }
      });
      if (chrome.runtime && chrome.runtime.onMessage) {
        chrome.runtime.onMessage.addListener(function (msg) {
          if (msg && msg.type === 'lxq-config' && msg.config) {
            Object.assign(Config.all(), msg.config);
            Config.persist();
            Bus.emit('config', Config.all());
          }
        });
      }
    }
  } catch (e) {}

  /* ------------------------------------------------------------------ *
   * DOM 小工具
   * ------------------------------------------------------------------ */
  function txt(el) {
    if (!el) return '';
    var s = el.innerText || el.textContent || '';
    return String(s).replace(/\s+/g, ' ').trim();
  }
  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    var st = window.getComputedStyle(el);
    if (!st) return true;
    if (st.visibility === 'hidden' || st.display === 'none') return false;
    if (parseFloat(st.opacity) < 0.05) return false;
    return true;
  }
  function safeClick(el) {
    if (!el) return false;
    // 跑在 Playwright 驱动里时，交给宿主用真实鼠标点（isTrusted=true，任何反自动化校验都过）
    try {
      var hostClick = PAGE.__lxqRealClick;
      if (typeof hostClick === 'function' && el.getBoundingClientRect) {
        var r = el.getBoundingClientRect();
        if (r && r.width > 1 && r.height > 1) {
          hostClick(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
          return true;
        }
      }
    } catch (e) {}
    try {
      var o = { bubbles: true, cancelable: true, view: PAGE };
      el.dispatchEvent(new MouseEvent('mouseover', o));
      el.dispatchEvent(new MouseEvent('mousedown', o));
      try {
        if (typeof PointerEvent === 'function') {
          el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'mouse' }));
          el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerType: 'mouse' }));
        }
      } catch (e) {}
      el.dispatchEvent(new MouseEvent('mouseup', o));
      if (typeof el.click === 'function') el.click();
      else el.dispatchEvent(new MouseEvent('click', o));
      return true;
    } catch (e) { return false; }
  }
  function fmt(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    var m = Math.floor(sec / 60), s = sec % 60;
    return (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function keyOf(el) {
    var a = el && el.closest ? el.closest('a[href]') : null;
    if (a && a.href) return a.href;
    var t = txt(el).slice(0, 40);
    return location.pathname + '#' + t;
  }

  /* 已完成记录 */
  var Done = {
    all: function () {
      try { return JSON.parse(localStorage.getItem(DONE_KEY) || '[]') || []; } catch (e) { return []; }
    },
    has: function (k) { return this.all().indexOf(k) !== -1; },
    add: function (k) {
      var a = this.all();
      if (a.indexOf(k) === -1) {
        a.push(k);
        if (a.length > 800) a = a.slice(-800);
        try { localStorage.setItem(DONE_KEY, JSON.stringify(a)); } catch (e) {}
      }
    },
    clear: function () { try { localStorage.removeItem(DONE_KEY); } catch (e) {} }
  };

  /* ------------------------------------------------------------------ *
   * 跨 iframe 取文档与视频
   * ------------------------------------------------------------------ */
  var Video = {
    docs: function () {
      var out = [];
      var walk = function (d) {
        if (!d || out.indexOf(d) !== -1) return;
        out.push(d);
        var fs;
        try { fs = d.querySelectorAll('iframe, frame'); } catch (e) { return; }
        for (var i = 0; i < fs.length; i++) {
          var cd = null;
          try { cd = fs[i].contentDocument; } catch (e) { cd = null; }
          if (cd && cd !== d) walk(cd);
        }
      };
      walk(document);
      return out;
    },
    find: function () {
      var docs = this.docs(), i, j, list;
      var first = null;
      for (i = 0; i < docs.length; i++) {
        try { list = docs[i].querySelectorAll('video'); } catch (e) { list = []; }
        for (j = 0; j < list.length; j++) {
          var v = list[j];
          if (!first) first = v;
          if (v.duration > 0 || v.currentSrc) return v;
        }
      }
      return first;
    },
    clickOverlay: function () {
      var docs = this.docs(), i, j;
      for (i = 0; i < docs.length; i++) {
        for (j = 0; j < SELECTORS.playOverlay.length; j++) {
          var el = null;
          try { el = docs[i].querySelector(SELECTORS.playOverlay[j]); } catch (e) { el = null; }
          if (el && isVisible(el)) { safeClick(el); return true; }
        }
      }
      return false;
    }
  };

  /* ------------------------------------------------------------------ *
   * 状态上报（子框架 → 顶层面板）
   * ------------------------------------------------------------------ */
  var Status = {
    line: '待机',
    set: function (s) {
      if (s === this.line) return;
      this.line = s;
      Bus.emit('status', s);
      if (!IS_TOP) {
        try { window.top.postMessage({ __lxq: true, kind: 'status', frame: FRAME_ID, line: s, href: location.href.slice(0, 120) }, '*'); } catch (e) {}
      }
    }
  };

  /* ------------------------------------------------------------------ *
   * 弹窗处理 / 随堂测拦截
   * ------------------------------------------------------------------ */
  var Quiz = {
    handle: function (box, text) {
      if (!Config.get('quizGuard')) return;
      var touched = box.getAttribute('data-lxq-quiz');
      if (touched) return;
      box.setAttribute('data-lxq-quiz', '1');
      try { var v = Video.find(); if (v && !v.paused) v.pause(); } catch (e) {}
      Logger.warn('拦截到答题弹窗「' + text.replace(/\s+/g, ' ').slice(0, 26) + '…」→ 需要人工作答，已暂停播放并跳过');
      Status.set('⚠ 需要人工答题');
      Bus.emit('alert', '有一道随堂题需要你作答，自动化已暂停该题处理。');
      if (Config.get('autoPickSingle')) {
        var radio = box.querySelector('input[type="radio"], .el-radio, .radio-item, li[class*="option"]');
        if (radio) { safeClick(radio); Logger.info('已按“优先第一项”勾选（判断题/单选题常见答案位）'); }
      }
    }
  };

  var Dialog = {
    scan: function () {
      if (!Config.get('killDialog')) return;
      var docs = Video.docs(), i, j, k;
      for (i = 0; i < docs.length; i++) {
        var boxes = [];
        for (j = 0; j < SELECTORS.dialog.length; j++) {
          var found = null;
          try { found = docs[i].querySelectorAll(SELECTORS.dialog[j]); } catch (e) { found = null; }
          if (!found) continue;
          for (k = 0; k < found.length; k++) boxes.push(found[k]);
        }
        for (k = 0; k < boxes.length; k++) {
          var box = boxes[k];
          if (!isVisible(box)) continue;
          var t = txt(box);
          if (!t || t.length > 600) continue;
          if (SELECTORS.quizHint.test(t) && !/继续学习|继续观看/.test(t)) { Quiz.handle(box, t); continue; }
          var ok = this.findOk(box);
          if (ok) {
            var label = txt(ok).slice(0, 12);
            var stamp = box.getAttribute('data-lxq-clicked');
            if (stamp === label) continue;
            box.setAttribute('data-lxq-clicked', label);

            var snippet = txt(box).replace(/\s+/g, ' ').slice(0, 26);
            if (/倍速|速度|加速/.test(snippet) && /正常|异常|过快|请勿/.test(snippet)) {
              RateLock.surrender('弹窗提示「' + snippet + '」');
            }
            Logger.ok('拦截弹窗「' + snippet + '…」→ 已点击「' + label + '」');
            safeClick(ok);
          }
        }
      }
    },
    // 绝不点击会触发整页刷新的按钮（否则黑屏页会陷入“刷新→还是黑屏→再刷新”）
    RISKY_RE: /刷新|重新加载|重新载入|重新进入|reload/i,

    findOk: function (box) {
      var all = [];
      try { all = Array.prototype.slice.call(box.querySelectorAll('button, a, span, div[role="button"], .el-button, .layui-layer-btn0, .btn')); } catch (e) { return null; }
      var i, t;
      for (i = 0; i < all.length; i++) {
        t = txt(all[i]);
        if (!t || t.length > 10) continue;
        if (this.RISKY_RE.test(t)) { Logger.warn('跳过一个会触发刷新的按钮「' + t + '」'); continue; }
        for (var j = 0; j < SELECTORS.okWords.length; j++) {
          if (t === SELECTORS.okWords[j] && isVisible(all[i])) return all[i];
        }
      }
      for (i = 0; i < all.length; i++) {
        t = txt(all[i]);
        if (!t || t.length > 10) continue;
        if (this.RISKY_RE.test(t)) continue;
        for (var m = 0; m < SELECTORS.okWords.length; m++) {
          if (t.indexOf(SELECTORS.okWords[m]) !== -1 && isVisible(all[i])) return all[i];
        }
      }
      return null;
    }
  };

  /* 原生 confirm/alert 兜底 */
  try {
    var rawConfirm = PAGE.confirm;
    PAGE.confirm = function (msg) {
      if (Config.get('enabled') && Config.get('killDialog')) {
        Logger.ok('拦截 confirm：' + String(msg || '').slice(0, 40));
        return true;
      }
      return rawConfirm.apply(PAGE, arguments);
    };
  } catch (e) {}

  /* ------------------------------------------------------------------ *
   * 页面导航
   * ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ *
   * 课程内章节列表（播放页右侧「上/中/下」）
   *   结构：<div class="$id--player_side_item--xxx [active]">
   *           <div class="…player_side_item_progress…">
   *             <span class="ant-progress-text" title="43.48%">43.48%</span>
   *           <div class="…player_side_item_title…">标题</div>
   *           <span class="learning">学习中</span> | <span class="not-complete">未学完</span>
   * ------------------------------------------------------------------ */
  var Chapter = {
    lastSwitch: null,     // 最近一次切换的章节，用于识别“无进展的重复点击”
    // 注意：active 不能排除，当前章节同时带 item 与 active 两个类名
    EXCLUDE_RE: /_(title|right|bottom|progress|wrap)--/i,
    _cache: { t: 0, items: [] },

    items: function (force) {
      var now = Date.now();
      // 空结果不缓存：章节列表常常比播放器晚渲染，缓存空值会导致一直找不到章节
      if (!force && this._cache.items.length && this._cache.t && now - this._cache.t < 1500) {
        return this._cache.items;
      }
      var out = [];
      var all;
      try { all = document.querySelectorAll('[class*="player_side_item"]'); } catch (e) { all = []; }
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        var cls = String(el.className || '');
        if (!/player_side_item/i.test(cls)) continue;
        if (this.EXCLUDE_RE.test(cls)) continue;              // 排除标题/右侧/进度/包裹层/active
        var titleEl = el.querySelector('[class*="player_side_item_title"]');
        if (!titleEl) continue;
        var title = txt(titleEl);
        if (!title) continue;

        // 本章时长（如 01:11:39）
        var dur = 0;
        var dm = String(txt(el)).match(/(\d{1,2}):(\d{2}):(\d{2})/);
        if (dm) dur = Number(dm[1]) * 3600 + Number(dm[2]) * 60 + Number(dm[3]);

        var pct = null;
        var pe = el.querySelector('.ant-progress-text');
        if (pe) {
          var raw = pe.getAttribute('title') || txt(pe);
          var m = String(raw).match(/([\d.]+)\s*%/);
          if (m) pct = Number(m[1]);
        }
        var box = null;
        try { box = el.getBoundingClientRect(); } catch (e) {}
        out.push({
          el: el,
          title: title,
          dur: dur,
          percent: pct,
          active: /active/i.test(cls),
          done: pct != null && pct >= 99.5,
          _w: box ? box.width : 0,
          _h: box ? box.height : 0
        });
      }

      // 站点会同时渲染桌面版与移动版两份章节列表，隐藏那份尺寸为 0：
      // 只要存在可见条目，就丢弃尺寸为 0 的副本（避免章节数翻倍、ETA 翻倍）
      var vis = out.filter(function (x) { return x._w > 0 && x._h > 0; });
      if (vis.length && vis.length < out.length) out = vis;

      // 再按“标题+时长”去重，防止同一份列表被重复匹配
      var seenCh = {};
      out = out.filter(function (x) {
        var k = x.title + '|' + x.dur;
        if (seenCh[k]) return false;
        seenCh[k] = 1;
        return true;
      });
      out.forEach(function (x) { delete x._w; delete x._h; });

      this._cache = { t: now, items: out };
      return out;
    },

    allDone: function () {
      var it = this.items();
      if (!it.length) return false;
      for (var i = 0; i < it.length; i++) { if (!it[i].done) return false; }
      return true;
    },

    activeItem: function () {
      var it = this.items();
      for (var i = 0; i < it.length; i++) { if (it[i].active) return it[i]; }
      return null;
    },

    // 第一个未完成的章节（按 DOM 顺序）——完全不依赖「上/中/下」这类标题文字
    firstPending: function () {
      var it = this.items(true);
      for (var i = 0; i < it.length; i++) { if (!it[i].done) return it[i]; }
      return null;
    },

    next: function () {
      var it = this.items(true);
      if (!it.length) return null;
      var idx = -1, i;
      for (i = 0; i < it.length; i++) { if (it[i].active) { idx = i; break; } }
      for (i = idx + 1; i < it.length; i++) { if (!it[i].done) return it[i]; }   // 当前之后的未完成
      for (i = 0; i < it.length; i++) { if (!it[i].done) return it[i]; }         // 兜底：任意未完成
      return null;
    },

    text: function () {
      var it = this.items();
      if (!it.length) return '';
      var done = 0, cur = '';
      for (var i = 0; i < it.length; i++) {
        if (it[i].done) done++;
        if (it[i].active) cur = it[i].title.slice(0, 12);
      }
      return '章节 ' + done + '/' + it.length + (cur ? ' · ' + cur : '');
    }
  };

  /* A6：单标签页互斥
   * 已有另一个标签页在运行时，本页不参与自动化（不做自动接管）。
   * 另一个页面关闭后最多 15 秒自动解除；也可点「刷新并解锁」立即解除。 */
  var SingleTab = {
    KEY: 'lxq_owner_v1',
    id: (function () { return Math.random().toString(36).slice(2, 8); })(),
    _t: 0,
    owner: function () {
      try { return JSON.parse(localStorage.getItem(this.KEY) || 'null'); } catch (e) { return null; }
    },
    occupied: function () {
      var o = this.owner();
      if (!o || !o.tab) return false;
      if (o.tab === this.id) return false;
      return (Date.now() - (o.t || 0)) < 15000;      // 15 秒内有续写就算活着
    },
    claim: function () {
      try { localStorage.setItem(this.KEY, JSON.stringify({ tab: this.id, t: Date.now() })); } catch (e) {}
    },
    beat: function () {
      var now = Date.now();
      if (now - this._t < 5000) return;
      this._t = now;
      this.claim();
    },
    // force=false：只释放自己的（页面关闭时用，避免误清别人的锁）
    // force=true ：强制清除（“刷新并解锁”按钮 / 控制台命令用）
    release: function (force) {
      try {
        var o = this.owner();
        if (force || (o && o.tab === this.id)) localStorage.removeItem(this.KEY);
      } catch (e) {}
    }
  };

  /* 接口驱动课程清单
   * /api/v5/edu/classes-v2/get-online-class-detail 的响应里，
   * data.courseList[].courseArr[] 就是全部课程：
   *   id / name / isRequired / myCourseProgress / credit / teachers
   * 用它构建队列，彻底避开虚拟滚动、同名课程、懒加载。
   */
  var ApiList = {
    _cache: { t: 0, items: [] },
    raw: function () {
      try {
        var caps = Net.captures || [];
        for (var i = caps.length - 1; i >= 0; i--) {
          if (caps[i].url.indexOf('get-online-class-detail') === -1) continue;
          var j = JSON.parse(caps[i].body);
          if (j && j.data && j.data.courseList) return j.data;
        }
      } catch (e) {}
      return null;
    },
    classId: function () {
      var m = location.pathname.match(/\/special\/([^\/?#]+)/);
      return m ? m[1] : '';
    },
    items: function (force) {
      var now = Date.now();
      if (!force && this._cache.t && now - this._cache.t < 5000) return this._cache.items;
      var data = this.raw();
      var out = [];
      var cid = this.classId();
      if (data && data.courseList) {
        for (var u = 0; u < data.courseList.length; u++) {
          var arr = (data.courseList[u] && data.courseList[u].courseArr) || [];
          for (var i = 0; i < arr.length; i++) {
            var c = arr[i];
            if (!c || !c.id) continue;
            var pct = (c.myCourseProgress == null) ? 0 : Number(c.myCourseProgress);
            // courseArr[].id 是“专题班-课程关联记录”的 id，详情页要用 courseId
            var realId = c.courseId || (c.course && c.course.id) || c.id;
            out.push({
              key: 'api:' + realId,
              title: String(c.name || ''),
              sig: ((c.teachers || [{}])[0] || {}).name || '',
              href: location.origin + '/detail/' + realId + (cid ? '?classId=' + cid : ''),
              dur: 0,
              percent: pct,
              done: pct >= 99.5,
              kind: c.isRequired ? 'req' : 'opt',
              credit: Number(c.credit) || 0,
              order: out.length
            });
          }
        }
      }
      this._cache = { t: now, items: out };
      return out;
    },
    stats: function () {
      var it = this.items();
      var req = 0, opt = 0, reqDone = 0, optDone = 0;
      for (var i = 0; i < it.length; i++) {
        if (it[i].kind === 'req') { req++; if (it[i].done) reqDone++; }
        else { opt++; if (it[i].done) optDone++; }
      }
      return { total: it.length, req: req, opt: opt, reqDone: reqDone, optDone: optDone };
    }
  };

  /* 精品课程（网络自学）
   * 列表接口 /api/v5/edu/course/get-courses-list，参数 {page,limit,type,categoryCode}
   * 返回 data[] 每项含 id / name / credit(学时) / courseProgress(进度) / chapter
   * 页面固定显示 15 门，靠分类标签切换不同课程。
   */
  var SelfStudy = {
    CATS: ['', '最新课程', '最热课程', '理论教育', '党性教育', '履职能力', '知识培训', '其他课程'],
    _cat: 0,
    _done: {},          // 已计入学时的课程 id（本地累加）

    _panel: null,      // 学分面板：{required, complete, count, rate}
    _list: [],         // 精品课程全量列表
    _doneIds: {},      // 平台认可的已完成课程 id
    _at: 0,

    // 同步平台数据（学分面板 + 课程列表）
    sync: function (force) {
      var self = this;
      if (!force && Date.now() - this._at < 20000) return Promise.resolve(this);
      this._at = Date.now();
      var uid = Net.userId();
      var year = new Date().getFullYear();
      try { year = (JSON.parse(localStorage.getItem('userState') || '{}').year) || year; } catch (e) {}
      var p1 = Net.api('/api/v5/edu/credit-v2/get-user-credit-panel',
        { userId: uid, year: year, isMonth: true, isCreditSource: true })
        .then(function (j) {
          var cc = j && j.data && j.data.courseCredit;
          if (!cc) return;
          self._panel = {
            required: Number(cc.requiredCredit) || 0,
            complete: Number(cc.completeCredit) || 0,
            count: Number(cc.count) || 0,
            rate: Number(cc.rate) || 0
          };
          var newIds = {};
          (cc.sourceList || []).forEach(function (x) { if (x && x.bizId) newIds[x.bizId] = Number(x.credit) || 0; });
          // 合并而不是清空：接口偶发失败时不会丢失历史完成记录
          for (var k in newIds) self._doneIds[k] = newIds[k];
        }).catch(function () {});

      var p2 = Net.api('/api/v5/edu/course/get-courses-list',
        { page: 1, limit: 100, type: '', categoryCode: '' })
        .then(function (j) {
          var arr = (j && j.data) || [];
          if (arr && arr.length) self._list = arr;
        }).catch(function () {});

      return Promise.all([p1, p2]).then(function () {
        try {
          localStorage.setItem('lxq_self_v1', JSON.stringify({
            at: Date.now(),
            panel: self._panel,
            ids: Object.keys(self._doneIds || {}),
            list: (self._list || []).map(function (c) {
              return { id: c.id, name: c.name, credit: c.credit, courseProgress: c.courseProgress };
            }).slice(0, 200)
          }));
        } catch (e) {}
        return self;
      });
    },

    panel: function () { return this._panel; },

    // 从抓包里解析课程列表（可能有多页多分类，按 id 去重）
    parse: function () {
      var out = [], seen = {};
      try {
        var caps = Net.captures || [];
        // 从最新往回读：同一门课以最新进度为准
        for (var i = caps.length - 1; i >= 0; i--) {
          if (caps[i].url.indexOf('get-courses-list') === -1) continue;
          var j = null;
          try { j = JSON.parse(caps[i].body); } catch (e) { continue; }
          var arr = (j && j.data) || [];
          if (!arr || !arr.length) continue;
          for (var k = 0; k < arr.length; k++) {
            var c = arr[k];
            if (!c || !c.id || seen[c.id]) continue;
            seen[c.id] = 1;
            var pct = (c.courseProgress == null) ? 0 : Number(c.courseProgress);
            out.push({
              id: c.id,
              name: String(c.name || ''),
              credit: Number(c.credit) || 0,
              percent: pct,
              done: pct >= 99.5
            });
          }
        }
      } catch (e) {}
      return out;
    },

    // 已获学时：优先用平台学分面板的数字
    earned: function () {
      if (this._panel) return this._panel.complete;
      var list = this.parse(), sum = 0, seen = {};
      for (var i = 0; i < list.length; i++) {
        if (!list[i].done) continue;
        if (seen[list[i].id]) continue;
        seen[list[i].id] = 1;
        sum += list[i].credit;
      }
      for (var k in this._done) { if (this._done.hasOwnProperty(k) && !seen[k]) sum += this._done[k]; }
      return Math.round(sum * 10) / 10;
    },

    target: function () {
      if (this._panel && this._panel.required > 0) return this._panel.required;
      var t = Number(Config.get('selfTarget'));
      return isFinite(t) && t > 0 ? t : 50;
    },

    reached: function () { return this.earned() >= this.target(); },

    // 换一个分类，触发页面重新拉一批课程
    nextCategory: function () {
      this._cat = (this._cat || 0) + 1;
      if (this._cat >= this.CATS.length) return false;
      var name = this.CATS[this._cat];
      try {
        var els = [].slice.call(document.querySelectorAll('div,span,li,a,button'));
        var hit = null;
        for (var i = 0; i < els.length; i++) {
          var t = (els[i].innerText || '').trim();
          if (t === name && t.length <= 6) { hit = els[i]; break; }
        }
        if (!hit) return false;
        hit.click();
        Logger.info('精品课程切换到分类：' + (name || '全部'));
        return true;
      } catch (e) { return false; }
    }
  };

  /* 学时看板：直接读平台学分面板，不做本地估算
   *   classCredit  → 集中培训（含网络专题=必修+选修、脱产等，这里只取总数）
   *   courseCredit → 网络自学（精品课程）
   */
  var Credit = {
    KEY: 'lxq_credit_v1',
    _data: null,          // { ji:{done,total,rate}, zi:{done,total,rate}, at }
    _timer: null,
    _busy: false,

    load: function () {
      if (this._data) return this._data;
      try {
        var d = JSON.parse(localStorage.getItem(this.KEY) || 'null');
        if (d && d.at) { this._data = d; return d; }
      } catch (e) {}
      return null;
    },

    // 把接口原始返回映射成看板数据（测试可直接调用）
    apply: function (raw) {
      if (!raw || !raw.data) return false;
      var cc = raw.data.classCredit || {};   // 集中培训
      var zc = raw.data.courseCredit || {};  // 网络自学
      this._data = {
        ji: {
          done: Number(cc.completeCredit) || 0,
          total: Number(cc.requiredCredit) || 0,
          rate: Number(cc.rate)
        },
        zi: {
          done: Number(zc.completeCredit) || 0,
          total: Number(zc.requiredCredit) || 0,
          rate: Number(zc.rate)
        },
        at: Date.now()
      };
      try { localStorage.setItem(this.KEY, JSON.stringify(this._data)); } catch (e) {}
      Bus.emit('credit', this._data);
      return true;
    },

    refresh: function () {
      var self = this;
      if (this._busy) return Promise.resolve(this._data);
      this._busy = true;
      var uid = Net.userId();
      var year = new Date().getFullYear();
      try { year = (JSON.parse(localStorage.getItem('userState') || '{}').year) || year; } catch (e) {}
      return Net.api('/api/v5/edu/credit-v2/get-user-credit-panel',
        { userId: uid, year: year, isMonth: true, isCreditSource: false })
        .then(function (j) {
          self._busy = false;
          if (!self.apply(j)) Logger.dbg('学时面板返回异常，保留上次数值');
          return self._data;
        })
        .catch(function (e) {
          self._busy = false;
          Logger.dbg('学时面板取数失败（保留上次数值）：' + e.message);
          return self._data;
        });
    },

    init: function () {
      var self = this;
      this.load();
      setTimeout(function () { try { self.refresh(); } catch (e) {} }, 3000);
      if (this._timer) clearInterval(this._timer);
      this._timer = setInterval(function () { try { self.refresh(); } catch (e) {} }, 600000);   // 10 分钟兜底
    }
  };

  /* A2：剩余时间（本节 + 本课，按当前倍速折算） */
  var ETA = {
    fmt: function (sec) {
      if (!isFinite(sec) || sec < 0) return '--:--';
      sec = Math.round(sec);
      var m = Math.floor(sec / 60), q = sec % 60;
      return (m < 10 ? '0' : '') + m + ':' + (q < 10 ? '0' : '') + q;
    },
    read: function (v) {
      var out = { section: '', course: '' };
      if (!v) return out;
      var rate = Number(v.playbackRate) || 1;
      var dur = Number(v.duration) || 0;
      var cur = Number(v.currentTime) || 0;
      if (dur > 0) out.section = this.fmt(Math.max(0, dur - cur) / rate);

      var items = [];
      try { items = Chapter.items(); } catch (e) { items = []; }
      if (items.length) {
        var remain = 0;
        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          if (it.done) continue;
          if (it.active) remain += Math.max(0, (dur || it.dur || 0) - cur);
          else if (it.dur) remain += it.dur * (1 - (it.percent || 0) / 100);
        }
        out.course = this.fmt(remain / rate);
      }
      return out;
    }
  };

  var Navigator = {
    lastNextAt: 0,
    lastEnterAt: 0,

    findNextButton: function () {
      var docs = Video.docs(), i, j, k;
      var cands = [];
      for (i = 0; i < docs.length; i++) {
        var list = [];
        try { list = docs[i].querySelectorAll('button, a, div[role="button"], li, span, .btn, [class*="next"], [class*="Next"]'); } catch (e) { list = []; }
        for (j = 0; j < list.length; j++) cands.push(list[j]);
      }
      for (k = 0; k < SELECTORS.nextWords.length; k++) {
        var w = SELECTORS.nextWords[k];
        for (i = 0; i < cands.length; i++) {
          var el = cands[i];
          var t = txt(el);
          if (!t || t.length > 16) continue;
          if (t.indexOf(w) === -1) continue;
          if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
          if (!isVisible(el)) continue;
          return el;
        }
      }
      return null;
    },

    next: function () {
      if (!Config.get('autoNext')) { Logger.info('自动切节已关闭，停留在当前节'); return; }
      if (Date.now() - this.lastNextAt < 5000) return;
      this.lastNextAt = Date.now();

      Dialog.scan();

      // 优先：播放页的章节列表（一门课内的多节）
      var ch = Chapter.next();
      var act = Chapter.activeItem();

      // 只剩“当前这一节”未完成 → 已经到最后一节，绝不能点自己重播
      if (ch && act && ch.el === act.el) {
        Logger.ok('已是最后一节，没有后续章节 → 判为本课结束');
        ch = null;
      }
      // 同一节刚切过仍无进展 → 平台进度滞后，不再重复点
      if (ch && Chapter.lastSwitch && Chapter.lastSwitch.title === ch.title &&
          Date.now() - Chapter.lastSwitch.at < 30000) {
        Logger.warn('「' + ch.title.slice(0, 16) + '」刚播放过仍无进展，按本课结束处理');
        ch = null;
      }

      if (ch) {
        Logger.ok('切换章节 → ' + ch.title.slice(0, 20) + '（当前 ' + (ch.percent != null ? ch.percent + '%' : '未知') + '）');
        Chapter.lastSwitch = { title: ch.title, at: Date.now() };
        safeClick(ch.el);
        setTimeout(function () { Engine.kick(); }, 2500);
        return;
      }

      // 没有可切换的章节 → 本课结束，整页回到清单
      if (Queue.hardReturn('本课小节已全部完成')) return;

      var cur = Video.find();
      if (cur) Done.add(keyOf(document.body));

      var btn = this.findNextButton();
      if (btn && safeClick(btn)) {
        Logger.ok('播放结束 → 点击「' + txt(btn).slice(0, 12) + '」进入下一节');
        setTimeout(function () { Engine.kick(); }, 2500);
        return;
      }
      Logger.warn('页面内没有可用的「下一节」按钮，尝试回到课程目录');
      if (this.gotoList()) { Queue.listAt = Date.now(); return; }
      var st = Queue.load();
      if (st && st.listUrl) {
        Logger.ok('本门课已结束，返回必修课清单复核进度');
        Queue.listAt = Date.now();
        Queue.navigate(st.listUrl);
        return;
      }
      Logger.warn('未找到目录入口，停在当前页等待人工处理（可能已是最后一节）');
      Status.set('待机：未找到下一节');
    },

    gotoList: function () {
      var docs = Video.docs(), i, j;
      var words = ['返回课程', '课程目录', '我的课程', '返回列表', '课程列表', '返回', '目录'];
      for (i = 0; i < docs.length; i++) {
        var links = [];
        try { links = docs[i].querySelectorAll('a, button, li, span, .btn'); } catch (e) { links = []; }
        for (j = 0; j < links.length; j++) {
          var el = links[j];
          var t = txt(el);
          if (!t || t.length > 10) continue;
          for (var k = 0; k < words.length; k++) {
            if (t.indexOf(words[k]) !== -1 && isVisible(el)) {
              if (safeClick(el)) { Logger.ok('返回目录：' + t); return true; }
            }
          }
        }
      }
      return false;
    },

    /* 在课程列表页自动挑一门未完成的课 */
    autoEnter: function () {
      if (!Config.get('autoplay')) return false;
      if (Date.now() - this.lastEnterAt < 8000) return false;

      var docs = Video.docs(), i, j;
      var pool = [];
      for (i = 0; i < docs.length; i++) {
        var list = [];
        try { list = docs[i].querySelectorAll('a[href], button, .btn, li, div[class*="item"]'); } catch (e) { list = []; }
        for (j = 0; j < list.length; j++) pool.push(list[j]);
      }

      var pick = null;
      for (i = 0; i < pool.length; i++) {
        var el = pool[i];
        var t = txt(el);
        if (!t || t.length > 30) continue;
        var hit = false;
        for (var k = 0; k < SELECTORS.enterWords.length; k++) {
          if (t.indexOf(SELECTORS.enterWords[k]) !== -1) { hit = true; break; }
        }
        if (!hit) continue;
        if (!isVisible(el)) continue;
        if (!el.closest(SELECTORS.courseBox)) continue;
        var href = el.href || keyOf(el);
        if (Done.has(href)) continue;
        // 优先「未完成 / 继续学习」字样
        if (/未完成|继续学习|继续观看|学习中/.test(t)) { pick = el; break; }
        if (!pick) pick = el;
      }

      if (!pick) return false;
      this.lastEnterAt = Date.now();
      Logger.ok('自动进入课程：' + txt(pick).slice(0, 20));
      safeClick(pick);
      setTimeout(function () { Engine.kick(); }, 3000);
      return true;
    }
  };

  /* ------------------------------------------------------------------ *
   * 黑匣子：把关键状态持续写进 localStorage
   * 作用：面板消失、脚本卡死时，仍能在控制台把现场捞出来
   *   copy(localStorage.getItem('lxq_blackbox_v1'))
   * ------------------------------------------------------------------ */
  var Blackbox = {
    KEY: 'lxq_blackbox_v1',
    MAX: 800,
    _buf: null,
    _last: 0,
    load: function () {
      if (this._buf) return this._buf;
      try { this._buf = JSON.parse(localStorage.getItem(this.KEY) || '[]') || []; } catch (e) { this._buf = []; }
      return this._buf;
    },
    flush: function () {
      try { localStorage.setItem(this.KEY, JSON.stringify(this._buf.slice(-this.MAX))); } catch (e) {}
    },
    add: function (ev, data, force) {
      var now = Date.now();
      if (!force && now - this._last < 1200) return;
      this._last = now;
      var buf = this.load();
      buf.push({ t: now, ev: ev, d: data || null });
      if (buf.length > this.MAX) buf.splice(0, buf.length - this.MAX);
      this.flush();
    },
    lastBeat: function () {
      var buf = this.load(), last = null;
      for (var i = 0; i < buf.length; i++) { if (buf[i].ev === 'beat') last = buf[i]; }
      return last;
    },
    stamp: function () {
      var d = new Date();
      var p2 = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + p2(d.getSeconds());
    },

    // 把黑匣子另存为本地文件（浏览器下载目录），不需要人工操作
    save: function (tag) {
      var name = null;
      try {
        var data = JSON.stringify(this.snapshot(), null, 1);
        name = 'lxq-blackbox-v' + VERSION + '-' + this.stamp() + (tag ? '-' + tag : '') + '.json';
        var blob = new Blob([data], { type: 'application/json' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        (document.body || document.documentElement).appendChild(a);
        a.click();
        setTimeout(function () { try { a.parentNode && a.parentNode.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 4000);
        Logger.ok('黑匣子已存成文件：' + name + '（在浏览器下载目录）');
      } catch (e) {
        Logger.warn('黑匣子另存失败：' + (e && e.message));
        name = null;
      }
      return name;
    },

    snapshot: function () {
      return {
        now: Date.now(),
        entries: this.load().slice(-120),
        state: {
          href: location.href,
          enabled: Config.get('enabled'),
          rate: Number(Config.get('rate') || 1),
          inArea: (function () { try { return Queue.inArea(); } catch (e) { return null; } })(),
          stage: Queue.stage,
          chapters: (function () { try { return Chapter.text(); } catch (e) { return ''; } })(),
          panel: { mounted: this.panelMounted || false }
        }
      };
    }
  };

  /* ------------------------------------------------------------------ *
   * 学时/总进度读取
   *   页面结构（连心桥）：
   *     <div class="…progress_status_item…">已获得：<span>8.5</span>/44.5学时</div>
   *     <div class="…progress_status_item…">总进度：<span>33.62%</span></div>
   *     <div role="progressbar" aria-valuenow="33.62">
   * ------------------------------------------------------------------ */
  var Hours = {
    read: function () {
      var out = { got: null, total: null, percent: null };
      var body = '';
      try { body = txt(document.body); } catch (e) { body = ''; }
      var m = body.match(/(?:已获得|已获|累计)[：:]?\s*([\d.]+)\s*\/\s*([\d.]+)\s*学时/);
      if (!m) {
        // 「已获学时 40/40」这种词序
        m = body.match(/(?:已获|累计|已有)\s*学时[^\d]{0,4}([\d.]+)\s*\/\s*([\d.]+)/);
      }
      if (m) { out.got = Number(m[1]); out.total = Number(m[2]); }
      var p = body.match(/总进度[：:]?\s*([\d.]+)\s*%/);
      if (p) out.percent = Number(p[1]);
      if (out.percent == null) {
        var bar = document.querySelector('[role="progressbar"][aria-valuenow]');
        if (bar) out.percent = Number(bar.getAttribute('aria-valuenow'));
      }
      if (out.percent == null && out.got != null && out.total) {
        out.percent = Math.round((out.got / out.total) * 10000) / 100;
      }
      return out;
    },
    text: function () {
      var h = this.read();
      if (h.got == null && h.percent == null) return '';
      var t = [];
      if (h.got != null) t.push('学时 ' + h.got + '/' + h.total);
      if (h.percent != null) t.push('总进度 ' + h.percent + '%');
      return t.join(' · ');
    },
    done: function () {
      var h = this.read();
      if (h.got != null && h.total != null && h.total > 0) {
        if (h.got >= h.total - 0.05) return true;      // 学时达标（平台判分口径）
      }
      return h.percent != null && h.percent >= 99.5;   // 或总进度达标
    }
  };

  /* ------------------------------------------------------------------ *
   * 必修课队列
   *   目标：登录后停在课程列表页，自动按页面顺序把必修课一门一门学完，
   *        每门结束后回列表复核进度（平台写回的百分比才是权威），直到全部 100%。
   *
   *   不写死选择器，改用三条通用特征去识别课程卡片：
   *     1) 卡片里含进度文本：百分比 / 已完成 / 未开始 / 学习中 / 未学习
   *     2) 卡片里有标题锚点 <a href>，或一段 4~60 字的纯文本标题
   *     3) 必修/选修归属：卡片自带标签 → 就近的标题容器 → 都没有则视为必修
   * ------------------------------------------------------------------ */
  /* ---------------- 刷新安全闸 ----------------
   * 所有整页刷新必须走 SafeReload.do()：
   *   · 60 秒内只允许一次
   *   · 每小时最多 5 次
   *   · 60 秒内页面加载超过 3 次 → 熔断 30 分钟，任何代码都不许再刷新
   */
  var SafeReload = {
    KEY: 'lxq_safe_reload_v1',
    BOOT_KEY: 'lxq_boots_v1',
    STORM_KEY: 'lxq_storm_until_v1',

    // 页面加载时调用：统计加载频率，超阈值则熔断
    boot: function () {
      var storm = false;
      try {
        var now = Date.now();
        var until = Number(sessionStorage.getItem(this.STORM_KEY) || 0);
        if (until > now) storm = true;

        var arr = [];
        try { arr = JSON.parse(sessionStorage.getItem(this.BOOT_KEY) || '[]') || []; } catch (e) { arr = []; }
        arr = arr.filter(function (t) { return now - t < 60000; });
        arr.push(now);
        sessionStorage.setItem(this.BOOT_KEY, JSON.stringify(arr.slice(-12)));

        // 正常加载（首次进入 + 一次重定向 + 手动刷新）最多 3~4 次；
        // 真正的刷新风暴是 3 秒级（≈20 次/分钟），阈值取 6 次/分钟
        if (arr.length > 10 && !storm) {
          sessionStorage.setItem(this.STORM_KEY, String(now + 5 * 60000));
          storm = true;
          try { Logger.err('检测到 60 秒内加载 ' + arr.length + ' 次，判定为刷新风暴 → 暂停自动刷新 5 分钟（学习不受影响）'); } catch (e) {}
        }
      } catch (e) {}
      return storm;
    },

    can: function () {
      try {
        var now = Date.now();
        if (Number(sessionStorage.getItem(this.STORM_KEY) || 0) > now) {
          return { ok: false, why: '刷新风暴熔断中' };
        }
        var r = JSON.parse(sessionStorage.getItem(this.KEY) || 'null') || { n: 0, t: now, last: 0 };
        if (now - r.t > 3600000) r = { n: 0, t: now, last: 0 };
        if (r.n >= 5) return { ok: false, why: '本小时刷新已达 5 次上限' };
        if (r.last && now - r.last < 60000) return { ok: false, why: '距上次刷新不足 60 秒' };
        return { ok: true, rec: r };
      } catch (e) { return { ok: true, rec: { n: 0, t: Date.now(), last: 0 } }; }
    },

    do: function (why) {
      var c = this.can();
      if (!c.ok) {
        try { Logger.warn('拒绝刷新（' + c.why + '）：' + (why || '')); } catch (e) {}
        return false;
      }
      var r = c.rec;
      r.n++;
      r.last = Date.now();
      try { sessionStorage.setItem(this.KEY, JSON.stringify(r)); } catch (e) {}
      try { Logger.warn('刷新页面（本小时第 ' + r.n + ' 次）：' + (why || '')); } catch (e) {}
      setTimeout(function () { try { location.reload(); } catch (e) {} }, 300);
      return true;
    }
  };

  function stageLabel(stage) {
    if (stage === 'opt') return '选修课 ';
    if (stage === 'self') return '网络自学课程 ';
    return '必修课 ';
  }

  var Queue = {
    KEY: 'lxq_auto_queue_v1',
    hook: null,
    state: null,
    navAt: 0,
    listAt: 0,
    finished: false,
    offTicks: 0,
    stage: 'req',      // req=必修阶段  opt=选修阶段
    allDone: false,    // 全部课程学完（持久化）
    optTried: false,

    /* ---------------- 状态存取 ---------------- */
    load: function () {
      if (this.state) return this.state;
      try { this.state = JSON.parse(localStorage.getItem(this.KEY) || 'null'); } catch (e) { this.state = null; }
      return this.state;
    },
    save: function () {
      try { localStorage.setItem(this.KEY, JSON.stringify(this.state)); } catch (e) {}
    },
    reset: function () {
      this.state = null;
      this.finished = false;
      this.allDone = false;
      try { localStorage.removeItem(this.KEY); } catch (e) {}
      Bus.emit('queue', '必修课：已重置，等待重新扫描');
    },

    // 平台新增专题班/必修课：解除「全部完成」的持久化锁，让「开始学习」可以重新开始
    clearAllDone: function () {
      this.allDone = false;
      this.finished = false;
      this.finishedAt = 0;
      var st = this.load();
      if (st) { st.allDone = false; st.allDoneAt = 0; this.state = st; this.save(); }
    },

    /* ---------------- 文本特征 ---------------- */
    PROGRESS_RE: /(\d{1,3}(?:\.\d+)?\s*%)|已完成|已学完|学完|未开始|未学习|待学习|学习中|进行中|继续学习/,

    // 状态文本必须“整串就是状态”：「学习中 60%」算，「学习中心」不算
    isStatusText: function (t) {
      var s2 = String(t || '').replace(/\s+/g, '');
      if (!s2 || s2.length > 14) return false;
      if (/^\d{1,3}(?:\.\d+)?%$/.test(s2)) return true;
      var words = ['已完成', '已学完', '已完成学习', '未开始', '未学习', '待学习', '学习中', '进行中', '继续学习', '已学习'];
      for (var i = 0; i < words.length; i++) {
        var w = words[i];
        if (s2.indexOf(w) !== 0) continue;
        var rest = s2.slice(w.length).replace(/\d{1,3}(?:\.\d+)?%?/g, '');
        if (!rest) return true;
      }
      return false;
    },

    parse: function (t) {
      var out = { percent: null, done: false, doing: false };
      var m = String(t).match(/(\d{1,3}(?:\.\d+)?)\s*%/);
      if (m) out.percent = Number(m[1]);
      if (/已完成|已学完|学完|完成学习|已通过/.test(t)) { out.done = true; if (out.percent == null) out.percent = 100; }
      if (/未开始|未学习|待学习|尚未学习|未观看/.test(t)) { if (out.percent == null) out.percent = 0; }
      if (/学习中|进行中|继续学习|正在学习/.test(t)) out.doing = true;
      if (out.percent != null && out.percent >= 100) out.done = true;
      return out;
    },

    /* ---------------- DOM 识别 ---------------- */
    // 状态类容器（.course-progress / .status-bar 之类）不能当成卡片本身
    STATUS_CLASS_RE: /progress|percent|status|schedule|state|bar|date|time|rate|icon/i,

    cardOf: function (el) {
      var node = el;
      for (var i = 0; i < 6 && node && node !== document.documentElement; i++) {
        var t = txt(node);
        if (t.length > 150) break;      // 150 字以上一定是整块容器，不是一张课
        var cls = String(node.className || '');
        var hasAnchor = !!(node.querySelector && node.querySelector('a[href]'));
        if (hasAnchor) return node;
        // 没有锚点时，要求是个有结构的盒子（≥2 个子元素）且不是状态条/图标之类
        if (!this.STATUS_CLASS_RE.test(cls) && node.children && node.children.length >= 2 && t.length >= 6) return node;
        node = node.parentElement;
      }
      return null;
    },

    NOISE_RE: /^(必修|选修|必修课|选修课|更多|详情|查看|去学习|开始学习|继续学习|立即学习|进入学习|播放|下载|收藏)\s*$/,

    TITLE_CLASS_RE: /title|name|subject|caption|courseName|course-name|tit\b/i,
    META_RE: /人数|次数|播放量|点赞|学时|学分|讲师:|作者:/,

    // 标题选择：锚点优先；否则按「字号大 + 类名像标题 + 长度适中」打分。
    // 这一步很关键——真实页面里标题下面那行「某教授、博士生导师」比标题还长。
    titleOf: function (card) {
      if (!card) return '';
      var a = card.querySelector ? card.querySelector('a[href]') : null;
      if (a) {
        var at = txt(a);
        if (at.length >= 2 && at.length <= 80 && !this.NOISE_RE.test(at) && !this.META_RE.test(at)) return at;
      }
      var best = '', bestScore = -1e9;
      var els = card.querySelectorAll ? card.querySelectorAll('*') : [];
      for (var i = 0; i < els.length && i < 80; i++) {
        var el = els[i];
        var t = txt(el);
        if (t.length < 2 || t.length > 80) continue;
        if (this.PROGRESS_RE.test(t) || this.NOISE_RE.test(t)) continue;
        if (this.META_RE.test(t)) continue;              // 学习人数/观看次数/xx学时
        if (/^[\d.%\s]+$/.test(t)) continue;             // 「8.5」「33.62%」这种纯数字
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) continue; // 「00:43:48」这种时长
        if (/[·]/.test(t)) continue;                     // 「马宝成 · 2.5学时」这种署名行
        var fs = 0;
        try { fs = parseFloat(window.getComputedStyle(el).fontSize) || 0; } catch (e) { fs = 0; }
        var score = fs * 10 - t.length * 0.35;
        if (/^H[1-4]$/.test(el.tagName)) score += 60;
        if (this.TITLE_CLASS_RE.test(String(el.className || ''))) score += 40;
        if (score > bestScore) { bestScore = score; best = t; }
      }
      return best;
    },

    hrefOf: function (card) {
      var as = card.querySelectorAll ? card.querySelectorAll('a[href]') : [];
      for (var i = 0; i < as.length; i++) {
        var h = as[i].getAttribute('href') || '';
        if (!h || h === '#' || /^javascript:/i.test(h)) continue;
        try { return new URL(h, location.href).href; } catch (e) {}
      }
      return '';
    },

    sectionOf: function (card) {
      var node = card;
      for (var i = 0; i < 8 && node && node !== document.body; i++) {
        var h = node.querySelector ? node.querySelector('h1,h2,h3,h4,h5,.title,[class*="title"],[class*="head"],[class*="name"]') : null;
        if (h) {
          var t = txt(h);
          if (t.length < 30 && /必修|选修/.test(t)) return /必修/.test(t) ? 'req' : 'opt';
        }
        node = node.parentElement;
      }
      return '';
    },

    requiredOf: function (card) {
      var t = txt(card);
      if (/必修/.test(t)) return 'req';
      if (/选修/.test(t)) return 'opt';
      return this.sectionOf(card);
    },

    // 从状态元素向上，找第一个能取出标题的容器——比按类名猜卡片更可靠
    locateCard: function (el) {
      var node = el;
      for (var i = 0; i < 7 && node && node !== document.documentElement; i++) {
        var t = txt(node);
        if (t.length > 300) break;                       // 再往上就是整个列表了
        // 学时/总进度区块不是课程卡
        if (/总进度|已获得|进度计算规则/.test(t) && t.length < 200) break;
        var title = this.titleOf(node);
        if (title && title.length >= 2) return { card: node, title: title };
        node = node.parentElement;
      }
      return null;
    },

    keyOf: function (card, title, href) {
      if (href) return href;
      var id = card.getAttribute && (card.getAttribute('data-id') || card.getAttribute('id'));
      return (id ? 'id:' + id : 't:' + title) + '@' + location.pathname;
    },

    /* ---------------- 必修课 / 选修课 标签页 ----------------
     * 真实页面（连心桥）是用顶部 Tab 区分必修/选修的，卡片本身没有「必修」字样：
     *   必修课(16) | 选修课(4)
     * 所以要靠 Tab 判断归属，并保证当前停在「必修课」上。 */
    TAB_RE: /^(必修课|选修课|全部课程|全部)(?:[（(](\d+)[)）])?$/,
    ACTIVE_RE: /(^|\s)(on|active|cur|current|sel|selected|checked|this|layui-this|is-active)(\s|$)/i,

    findTabs: function () {
      var out = { req: null, opt: null, reqCount: 0, optCount: 0 };
      var all;
      try { all = document.querySelectorAll('a, li, div, span, button, p, label'); } catch (e) { return out; }
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        if (el.children && el.children.length > 1) continue;
        var t = txt(el).replace(/\s+/g, '');
        if (!t || t.length > 12) continue;
        var m = t.match(this.TAB_RE);
        if (!m) continue;
        var num = m[2] ? Number(m[2]) : 0;
        if (m[1].indexOf('必修') === 0) { if (!out.req) { out.req = el; out.reqCount = num; } }
        else if (m[1].indexOf('选修') === 0) { if (!out.opt) { out.opt = el; out.optCount = num; } }
      }
      return out;
    },

    isActiveTab: function (el) {
      if (!el || !el.getAttribute) return false;
      if (el.getAttribute('aria-selected') === 'true') return true;
      if (this.ACTIVE_RE.test(String(el.className || ''))) return true;
      var p = el.parentElement;
      if (p && this.ACTIVE_RE.test(String(p.className || ''))) return true;
      var gp = p && p.parentElement;
      if (gp && this.ACTIVE_RE.test(String(gp.className || ''))) return true;
      return false;
    },

    // 类名看不出选中态时，用底色深浅兜底：选中的 Tab 有明显底色
    isActiveByStyle: function (el, other) {
      if (!el || !other) return false;
      try {
        var a = window.getComputedStyle(el).backgroundColor || '';
        var b = window.getComputedStyle(other).backgroundColor || '';
        if (a === b) return false;
        var m = a.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
        if (!m) return false;
        var alpha = (m[4] === undefined) ? 1 : Number(m[4]);
        return alpha > 0.3;
      } catch (e) { return false; }
    },

    tabContext: function () {
      var tabs = this.findTabs();
      this.tabInfo = tabs;
      if (tabs.req && this.isActiveTab(tabs.req)) return 'req';
      if (tabs.opt && this.isActiveTab(tabs.opt)) return 'opt';
      if (tabs.req && tabs.opt) {
        var reqOn = this.isActiveByStyle(tabs.req, tabs.opt);
        var optOn = this.isActiveByStyle(tabs.opt, tabs.req);
        if (reqOn && !optOn) return 'req';
        if (optOn && !reqOn) return 'opt';
      }
      return '';
    },

    ensureStageTab: function () {
      var tabs = this.findTabs();
      this.tabInfo = tabs;
      var want = this.stage === 'opt' ? tabs.opt : tabs.req;
      var other = this.stage === 'opt' ? tabs.req : tabs.opt;
      if (!want) return false;
      if (this.isActiveTab(want)) return false;
      if (other && this.isActiveTab(other)) {
        if (Date.now() - (this.tabAt || 0) < 20000) return false;
        this.tabAt = Date.now();
        Logger.ok('切换标签页 →「' + txt(want) + '」');
        safeClick(want);
        return true;
      }
      return false;
    },
    ensureRequiredTab: function () { return this.ensureStageTab(); },

    // A3：SPA 的滚动容器常常是内层 div，不是 window
    findScroller: function () {
      try {
        var card = document.querySelector('[class*="Card--card--"]');
        var node = card;
        while (node && node !== document.body) {
          if (node.scrollHeight > node.clientHeight + 20) {
            var st = window.getComputedStyle(node);
            if (/(auto|scroll)/.test(String(st.overflowY || '')) || node.scrollHeight > node.clientHeight + 60) return node;
          }
          node = node.parentElement;
        }
      } catch (e) {}
      return document.scrollingElement || document.documentElement;
    },

    // 虚拟滚动：逐屏向下走，每屏都合并一次，直到滚到底
    startHarvest: function (expect) {
      this.harvest = { expect: expect, stall: 0, last: 0 };
      Logger.info('清单为虚拟滚动，开始逐屏收集（目标 ' + expect + ' 门）');
    },

    harvestStep: function () {
      var h = this.harvest;
      if (!h) return false;
      var sc = this.findScroller();
      if (!sc) { this.harvest = null; return false; }

      // ① 先把当前屏合并进队列
      var st = this.build(true);
      var got = (st && st.items) ? st.items.length : 0;

      // ② 数量够了就提前结束
      if (h.expect && got >= h.expect) {
        try { sc.scrollTop = 0; } catch (e) {}
        this.harvest = null;
        Logger.info('逐屏收集完成：' + got + '/' + h.expect + ' 门');
        return false;
      }

      // ③ 到底了就结束
      var atBottom = (sc.scrollTop + sc.clientHeight) >= (sc.scrollHeight - 8);
      if (atBottom) {
        try { sc.scrollTop = 0; } catch (e) {}
        this.harvest = null;
        Logger.info('逐屏收集结束：' + got + '/' + (h.expect || '?') + ' 门');
        return false;
      }

      // ④ 往下走一屏，等渲染
      try {
        sc.scrollTop = sc.scrollTop + Math.max(150, Math.floor(sc.clientHeight * 0.8));
        sc.dispatchEvent(new Event('scroll', { bubbles: true }));
      } catch (e) {}
      this.scrollWaitUntil = Date.now() + 800;
      return true;
    },

    autoScroll: function (got, expect) {
      if (Date.now() - (this.scrollAt || 0) < 3000) return false;
      if ((this.scrollTries || 0) >= 3) return false;
      this.scrollAt = Date.now();
      this.scrollTries = (this.scrollTries || 0) + 1;

      var cards = [];
      try { cards = document.querySelectorAll('[class*="Card--card--"]'); } catch (e) {}
      var last = cards.length ? cards[cards.length - 1] : null;

      Logger.info('清单标注 ' + expect + ' 门，已识别 ' + got + ' 门，滚动加载（第 ' + this.scrollTries + ' 次）…');

      try {
        var sc = this.findScroller();
        if (sc) {
          sc.scrollTop = sc.scrollHeight;
          try { sc.dispatchEvent(new Event('scroll', { bubbles: true })); } catch (e) {}
        }
      } catch (e) {}
      try { if (last && last.scrollIntoView) last.scrollIntoView({ block: 'end' }); } catch (e) {}
      try { window.scrollTo(0, (document.body && document.body.scrollHeight) || 99999); } catch (e) {}

      this.scrollWaitUntil = Date.now() + 2500;   // 虚拟列表重渲染需要更久
      return true;
    },

    /* ---------------- 连心桥真实卡片结构直采 ----------------
     * <div class="Card--card--QMqJQ9u">
     *   <div class="Card--card_cover--...">…</div>
     *   <div class="Card--card_detail--...">
     *     <div class="Card--card_title--jSFtSGt">标题</div>
     *     <div class="Card--card_subtitle--...">…学时…人数…</div>
     *   </div>
     * </div>
     * 注意：卡片上没有 data-id，无法拼 URL，必须点击进入。
     * ------------------------------------------------------------------ */
    CARD_CLASS_RE: /Card--card--/,
    CARD_PART_RE: /(card_cover|card_detail|card_title|card_subtitle|card_cover_tag)/,

    collectByCardClass: function () {
      var out = [], seen = {};
      var all;
      try { all = document.querySelectorAll('[class*="Card--card--"]'); } catch (e) { return out; }
      for (var i = 0; i < all.length; i++) {
        var el = all[i];
        var cls = String(el.className || '');
        if (this.CARD_PART_RE.test(cls)) continue;          // 只要卡片本体
        var titleEl = el.querySelector('[class*="card_title"]');
        var title = titleEl ? txt(titleEl) : '';
        if (!title) continue;
        // 唯一标识：标题 + 讲师 + 学时（平台存在同名课程，仅用标题会互相覆盖）
        var sub0 = '';
        var subEl = el.querySelector('[class*="card_subtitle"]');
        if (subEl) sub0 = txt(subEl);
        var mSig = sub0.match(/^(.{1,10}?)\s*·\s*([\d.]+)\s*学时/);
        var teacher = mSig ? mSig[1] : '';
        var hours = mSig ? mSig[2] : '';
        var sig = mSig ? mSig[0] : '';
        var key = 'card:' + title + '|' + teacher + '|' + hours;
        if (seen[key]) { seen[key] = (seen[key] || 0) + 1; key = key + '#' + seen[key]; } else { seen[key] = 1; }
        var t = txt(el);
        // 专题培训选择页的卡片（培训时间/查看详情）不是课程，跳过
        if (/培训时间|查看详情/.test(t)) continue;
        // 标题是纯时长的，是播放器的时间显示，不是课程
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(String(title).trim())) continue;
        var p = this.parse(t);                              // 卡片里带「学习进度：15.98%」或「已完成」
        out.push({
          key: key,
          title: title,
          sig: sig,
          href: this.hrefOf(el),
          order: out.length,
          percent: p.percent,
          done: p.done,
          kind: this.requiredOf(el) || this.tabContext()
        });
      }
      return out;
    },

    /* ---------------- 扫描 ---------------- */
    collect: function () {
      // 优先走真实结构直采，命中就不再靠启发式猜
      var byClass = this.collectByCardClass();
      if (byClass.length) return byClass;

      var out = [];
      var seen = {};
      var docs = Video.docs();
      for (var di = 0; di < docs.length; di++) {
        var d = docs[di];
        var all;
        try { all = d.querySelectorAll('body *'); } catch (e) { continue; }
        for (var i = 0; i < all.length; i++) {
          var el = all[i];
          if (el.children && el.children.length > 3) continue;
          var t = txt(el);
          if (!t || t.length > 20) continue;
          // 只认“整串就是状态”的元素，避免把标题、副标题里的字当成进度
          if (!this.isStatusText(t)) continue;
          // 只有“纯百分比”才可能是学时进度条上的数字；「已完成 100%」这类要保留
          if (/^\d{1,3}(?:\.\d+)?%$/.test(t.replace(/\s+/g, ''))) {
            var up = el, inProgress = false;
            for (var u = 0; u < 3 && up && up !== document.body; u++) {
              if (/progress/i.test(String(up.className || ''))) { inProgress = true; break; }
              up = up.parentElement;
            }
            if (inProgress) continue;
          }
          var loc = this.locateCard(el);
          if (!loc) continue;
          var card = loc.card, title = loc.title;
          var href = this.hrefOf(card);
          var key = this.keyOf(card, title, href);
          if (seen[key]) continue;
          seen[key] = 1;

          var p = this.parse(t);
          if (p.percent == null) {
            // 状态元素没写百分比时，再到卡片自身文本里找一次（限长度，防误读整页）
            var cp = this.parse(txt(card).slice(0, 150));
            if (cp.percent != null) p.percent = cp.percent;
            if (cp.done && !p.done) p.done = true;
          }
          out.push({
            key: key, title: title, href: href, order: out.length,
            percent: p.percent, done: p.done, kind: this.requiredOf(card) || this.tabContext()
          });
        }
      }
      return out;
    },

    // 精品课程（网络自学）队列
    buildFromSelf: function () {
      var raw = SelfStudy._list && SelfStudy._list.length ? SelfStudy._list : null;
      var list;
      if (raw) {
        list = raw.map(function (c) {
          var done = !!SelfStudy._doneIds[c.id];
          return { id: c.id, name: String(c.name || ''), credit: Number(c.credit) || 0,
                   percent: done ? 100 : (Number(c.courseProgress) || 0), done: done };
        });
      } else {
        list = SelfStudy.parse();
      }
      if (!list.length) return null;
      var now = Date.now();
      var st = this.load() || { items: [], createdAt: now };
      if (st.schema !== 3) { st.items = []; st.schema = 3; }
      var old = {};
      (st.items || []).forEach(function (it) { old[it.key] = it; });

      st.items = list.map(function (c, idx) {
        var prev = old['self:' + c.id] || {};
        return {
          key: 'self:' + c.id,
          title: c.name,
          sig: '',
          href: location.origin + '/detail/' + c.id,
          order: (prev.order != null) ? prev.order : idx,
          percent: c.percent,
          bestPercent: Math.max(prev.bestPercent || 0, c.percent || 0),
          completed: !!c.done,
          attempts: prev.attempts || 0,
          skipped: prev.skipped || false,
          credit: c.credit,
          lastSeen: now
        };
      });
      st.requiredCount = st.items.length;
      st.scannedAt = now;
      st.stage = 'self';
      st.fromApi = true;
      this.state = st;
      this.save();

      var doneN = 0;
      st.items.forEach(function (i) { if (i.completed) doneN++; });
      var nx = this.next();
      Bus.emit('queue', '网络自学课程 ' + doneN + '/' + st.items.length + ' 完成 · 已获 ' +
        SelfStudy.earned() + '/' + SelfStudy.target() + ' 学时' +
        (nx ? ' · 下一门：' + nx.title.slice(0, 14) : ' · 本批已学完'));
      return st;
    },

    // 用接口数据构建队列（优先）
    buildFromApi: function () {
      var apiItems = ApiList.items(true);
      if (!apiItems.length) return null;

      var now = Date.now();
      var st = this.load() || { items: [], createdAt: now, listUrl: location.href };
      st.listUrl = st.listUrl || location.href;
      if (st.schema !== 3) { st.items = []; st.schema = 3; }

      var old = {};
      (st.items || []).forEach(function (it) { old[it.key] = it; });

      var pool = apiItems.filter(function (c) { return c.kind === this.stage; }, this);
      if (!pool.length) pool = apiItems;

      st.items = pool.map(function (c, idx) {
        var prev = old[c.key] || {};
        var better = c.percent > (prev.bestPercent || 0);
        return {
          key: c.key,
          title: c.title,
          sig: c.sig,
          href: c.href,
          order: (prev.order != null) ? prev.order : idx,
          percent: c.percent,
          bestPercent: Math.max(prev.bestPercent || 0, c.percent || 0),
          completed: !!c.done,
          attempts: better ? 0 : (prev.attempts || 0),
          skipped: better ? false : (prev.skipped || false),
          credit: c.credit,
          lastSeen: now
        };
      });

      st.requiredCount = st.items.length;
      st.scannedAt = now;
      st.stage = this.stage;
      st.fromApi = true;
      this.state = st;
      this.save();

      var doneN = 0;
      st.items.forEach(function (i) { if (i.completed) doneN++; });
      var nx = this.next();
      var st2 = ApiList.stats();
      var hs = Hours.text();
      Bus.emit('queue', stageLabel(this.stage) + doneN + '/' + st.items.length + ' 完成' +
        (nx ? ' · 下一门：' + nx.title.slice(0, 14) : ' · 本阶段完成') +
        ' · 接口数据 ' + st2.req + '必修/' + st2.opt + '选修' + (hs ? ' · ' + hs : ''));
      return st;
    },

    build: function (force) {
      // 只在清单页扫描：播放页上的时长文本、章节标题很容易被误认成课程卡
      if (!this.isListPage()) {
        if (!this._warnedNotList) {
          Logger.info('当前不在课程清单页，跳过扫描（避免把播放页元素误认成课程）');
          this._warnedNotList = true;
        }
        return this.state;
      }
      this._warnedNotList = false;
      var now = Date.now();
      if (!force && this.builtAt && now - this.builtAt < 3000) return this.state;
      this.builtAt = now;

      var cards = this.collect();
      if (!cards.length) return this.state;

      var req = [], opt = [], unknown = [];
      for (var i = 0; i < cards.length; i++) {
        if (cards[i].kind === 'req') req.push(cards[i]);
        else if (cards[i].kind === 'opt') opt.push(cards[i]);
        else unknown.push(cards[i]);
      }
      // 按当前阶段筛选：必修阶段只学必修，选修阶段只学选修
      var pool = this.stage === 'opt' ? opt : req;
      var use = pool.length ? pool : cards;
      if (!pool.length) {
        Logger.warn('未识别到「' + (this.stage === 'opt' ? '选修' : '必修') + '」标记，按全部课程处理（共 ' + cards.length + ' 门）');
      }

      var st = this.load() || { items: [], createdAt: now, listUrl: location.href };
      // key 规则升级（标题+讲师+学时）：旧 key 无法匹配，清空重扫一次
      if (st.schema !== 3) {
        if (st.items && st.items.length) Logger.info('队列结构升级：旧清单已清空并重新扫描（同名课程不再互相覆盖）');
        st.items = [];
        st.schema = 3;
      }
      st.fromApi = false;
      st.listUrl = st.listUrl || location.href;
      var old = {};
      (st.items || []).forEach(function (it) { old[it.key] = it; });

      var self = this;
      // 虚拟滚动：DOM 里只挂载一部分卡片，所以必须“累积合并”，
      // 不能因为某次扫描没看到某门课就把它丢弃。
      var scanned = {};
      var merged = use.map(function (c, idx) {
        scanned[c.key] = true;
        var prev = old[c.key] || {};
        var pct = c.percent;
        var best = Math.max(prev.bestPercent || 0, pct || 0);
        var improved = pct != null && pct > (prev.bestPercent || 0);
        var done = !!c.done || (prev.completed === true && pct == null);
        return {
          key: c.key,
          title: c.title,
          sig: c.sig || prev.sig || '',
          href: c.href,
          order: (prev.order != null) ? prev.order : (st.orderSeq = (st.orderSeq || 0) + 1),
          percent: pct != null ? pct : (prev.percent != null ? prev.percent : null),
          bestPercent: best,
          completed: done,
          attempts: improved ? 0 : (prev.attempts || 0),
          skipped: improved ? false : (prev.skipped || false),
          lastSeen: now
        };
      });

      // 把历史里本次没扫到、且尚未完成的课程补回来（虚拟滚动时它们是暂时不可见）
      var added = 0;
      (st.items || []).forEach(function (it) {
        if (scanned[it.key]) return;
        if (it.completed) return;
        merged.push(it);
        added++;
      });
      if (added) Logger.info('已合并历史未完成课程 ' + added + ' 门（清单是虚拟滚动，本次未挂载）');

      merged.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      st.items = merged;
      st.requiredCount = st.items.length;
      st.scannedAt = now;
      st.optionalCount = req.length ? opt.length : 0;
      this.state = st;
      this.save();

      var doneN = 0;
      st.items.forEach(function (it) { if (it.completed) doneN++; });
      var nx = this.next();
      st.stage = this.stage;
      var hs = Hours.text();
      Bus.emit('queue', stageLabel(this.stage) + doneN + '/' + st.items.length + ' 完成' +
        (nx ? ' · 下一门：' + nx.title.slice(0, 14) : ' · 本阶段完成') + (hs ? ' · ' + hs : ''));
      return st;
    },

    next: function () {
      var st = this.load();
      if (!st || !st.items) return null;
      for (var i = 0; i < st.items.length; i++) {
        var it = st.items[i];
        if (it.completed || it.skipped) continue;
        if ((it.attempts || 0) >= 5 && canMarkFailed(it)) {
          if (!it.skipped) { it.skipped = true; Logger.warn('「' + it.title + '」重试 5 次仍未完成，跳过'); }
          continue;
        }
        return it;
      }
      return null;
    },

    /* ---------------- 打开课程 ---------------- */
    navigate: function (url) {
      // 跳转闸：60 秒内最多 4 次页面跳转；超限则停 5 分钟
      // （刷新闸只管 reload，页面跳转同样是“循环”的来源）
      try {
        var nowN = Date.now();
        if (Number(sessionStorage.getItem('lxq_nav_hold_v1') || 0) > nowN) {
          Logger.warn('跳转已熔断，暂停自动跳转中（剩余 ' +
            Math.ceil((Number(sessionStorage.getItem('lxq_nav_hold_v1')) - nowN) / 60000) + ' 分钟）');
          return;
        }
        var hist = [];
        try { hist = JSON.parse(sessionStorage.getItem('lxq_nav_hist_v1') || '[]') || []; } catch (e) { hist = []; }
        hist = hist.filter(function (t) { return nowN - t < 60000; });
        if (hist.length >= 8) {
          sessionStorage.setItem('lxq_nav_hold_v1', String(nowN + 5 * 60000));
          Logger.err('60 秒内跳转已达 ' + hist.length + ' 次 → 判定为跳转循环，暂停自动跳转 5 分钟');
          Status.set('跳转熔断中（疑似循环）');
          return;
        }
        hist.push(nowN);
        sessionStorage.setItem('lxq_nav_hist_v1', JSON.stringify(hist));
      } catch (e) {}

      this.navAt = Date.now();
      if (this.hook) { this.hook(url); return; }
      try { location.href = url; } catch (e) { Logger.err('跳转失败：' + e.message); }
    },

    findByTitle: function (title, sig) {
      var docs = Video.docs();
      // 优先按「卡片」定位，再用 sig（讲师 · 学时）区分同名课程
      for (var i = 0; i < docs.length; i++) {
        var cards = [];
        try { cards = docs[i].querySelectorAll('[class*="Card--card--"]'); } catch (e) { cards = []; }
        for (var j = 0; j < cards.length; j++) {
          var card = cards[j];
          if (this.CARD_PART_RE.test(String(card.className || ''))) continue;
          var tEl = card.querySelector('[class*="card_title"]');
          if (!tEl || txt(tEl) !== title) continue;
          if (sig && txt(card).indexOf(sig) === -1) continue;
          return tEl;
        }
      }
      for (var i2 = 0; i2 < docs.length; i2++) {
        var all;
        try { all = docs[i2].querySelectorAll('a, button, li, div, span'); } catch (e) { continue; }
        for (var j2 = 0; j2 < all.length; j2++) {
          if (txt(all[j2]) === title && isVisible(all[j2])) return all[j2];
        }
      }
      return null;
    },

    open: function (item) {
      if (!item) return false;
      var sto = this.load() || {};
      sto.items = sto.items || [];
      var hit = null;
      for (var oi = 0; oi < sto.items.length; oi++) {
        if (sto.items[oi].key === item.key) { hit = sto.items[oi]; break; }
      }
      if (hit) {
        hit.attempts = (hit.attempts || 0) + 1;
        item.attempts = hit.attempts;
      } else {
        item.attempts = (item.attempts || 0) + 1;
        sto.items.push(item);
      }
      sto.currentKey = item.key;
      this.state = sto;
      this.save();
      this.navAt = Date.now();          // 让 step() 在 12 秒内不要重复推进
      Logger.ok('进入必修课（第 ' + (item.order + 1) + ' 门，第 ' + item.attempts + ' 次）：' + item.title);

      // 有真实 URL 最省事
      if (item.href) { this.navigate(item.href); return true; }
      // 无 href（卡片点击进入）：交给多目标点击；进入后是整页加载还是 SPA 路由由站点决定

      var el = this.findByTitle(item.title, item.sig);
      if (!el) {
        Logger.warn('找不到「' + item.title.slice(0, 18) + '」这个卡片元素');
        this.lastFailHtml = '卡片元素未找到：' + item.title;
        return false;
      }

      var loc = this.locateCard(el);
      var card = (loc && loc.card) || el;

      // 点击目标：Card--card 根部（React 组件的点击处理挂这里）→ 标题 → 上溯 → 封面 → 按钮
      var targets = [];
      var cardRoot = null;
      try { cardRoot = el.closest('[class*="Card--card--"]'); } catch (e) { cardRoot = null; }
      if (cardRoot && !this.CARD_PART_RE.test(String(cardRoot.className || ''))) targets.push(cardRoot);
      var up = el;
      for (var d = 0; d < 5 && up && up !== document.body; d++) {
        var cls = String(up.className || '');
        var hasIdAttr = false;
        if (up.attributes) {
          for (var ai = 0; ai < up.attributes.length; ai++) {
            if (/id/i.test(up.attributes[ai].name)) { hasIdAttr = true; break; }
          }
        }
        // 只要卡片级容器：带 id 属性，或类名像 card/item/course/ware
        if (d === 0 || hasIdAttr || /(card|item|course|ware|lesson|subject)/i.test(cls)) {
          if (targets.indexOf(up) === -1) targets.push(up);
        }
        up = up.parentElement;
      }

      // 找卡片里的“开始/继续学习”按钮与封面图，作为备选点击目标
      var btn = null;
      var cands = card.querySelectorAll ? card.querySelectorAll('button, a, span, div') : [];
      for (var i = 0; i < cands.length; i++) {
        var t = txt(cands[i]);
        if (!t || t.length > 10) continue;
        for (var k = 0; k < SELECTORS.enterWords.length; k++) {
          if (t.indexOf(SELECTORS.enterWords[k]) !== -1 && isVisible(cands[i])) { btn = cands[i]; break; }
        }
        if (btn) break;
      }
      var img = card.querySelector ? card.querySelector('img') : el.querySelector && el.querySelector('img');
      [btn, img, card].forEach(function (x) { if (x && targets.indexOf(x) === -1) targets.push(x); });

      var startUrl = location.href;
      var self = this;
      var idx = 0;
      var stepClick = function () {
        if (location.href !== startUrl) { Logger.ok('已进入课程页'); return; }
        if (idx >= targets.length) {
          // 最后一条路：不点了，直接从卡片里挖 id 拼 URL
          if (self.tryUrlFromAttrs(el)) return;
          Logger.warn('点击 ' + targets.length + ' 个位置都没跳转，且没挖到课程 id；卡片结构已记入诊断');
          self.lastFailHtml = String(card.outerHTML || '').slice(0, 1200);
          return;
        }
        var t2 = targets[idx++];
        Logger.info('点击目标 ' + idx + '/' + targets.length + '：' +
          (t2.tagName || '') + (t2.className ? '.' + String(t2.className).slice(0, 22) : ''));
        safeClick(t2);
        setTimeout(stepClick, 1200);
      };
      stepClick();
      return true;
    },

    /* ---------------- 从卡片里挖课程 id，直接拼 URL 跳转 ----------------
     * 页面是 SPA，卡片常常带 data-id / onclick="goDetail('cmJs...')" 这类信息，
     * 挖到 id 就能拼出 /detail/<id>，完全不需要模拟点击。
     * ------------------------------------------------------------------ */
    ID_RE: /[A-Za-z0-9]{16,32}/,

    buildDetailUrl: function (id) {
      if (!id) return '';
      var base = this.detailBase || (location.origin + '/detail/');
      return base.replace(/\/$/, '/') + id;
    },

    tryUrlFromAttrs: function (node0) {
      if (!node0) return false;
      try {
        // 先把祖先链上的 HTML 拼起来，卡片外层常常才是带 id 的那个
        var chain = [], node = node0;
        for (var d = 0; d < 5 && node && node !== document.body; d++) { chain.push(node); node = node.parentElement; }
        var html = chain.map(function (n) { return String(n.outerHTML || ''); }).join('');
        // a) HTML 里直接带着 /detail/xxx
        var m = html.match(/\/detail\/([A-Za-z0-9_-]{8,40})/);
        if (m) {
          Logger.ok('卡片 HTML 里带详情链接，直接跳转');
          this.navigate(this.buildDetailUrl(m[1]));
          return true;
        }
        // b) 扫属性：名称含 id 的才算，避免误抓
        var els = [];
        chain.forEach(function (n) {
          els.push(n);
          if (n.querySelectorAll) els = els.concat(Array.prototype.slice.call(n.querySelectorAll('*')));
        });
        for (var i = 0; i < els.length && i < 60; i++) {
          var el = els[i];
          if (!el.attributes) continue;
          for (var j = 0; j < el.attributes.length; j++) {
            var a = el.attributes[j];
            if (!/id/i.test(a.name)) continue;
            var v = String(a.value || '');
            var mm = v.match(this.ID_RE);
            if (mm) {
              var url = this.buildDetailUrl(mm[0]);
              Logger.ok('从属性 ' + a.name + ' 挖到课程 id：' + mm[0].slice(0, 12) + '…，直接跳转');
              this.navigate(url);
              return true;
            }
          }
        }
      } catch (e) {}
      return false;
    },

    /* ---------------- 学习区 ----------------
     * 目的：登录后落在「专题培训」选择页时，绝不自动点卡片。
     * 只有用户在正确的清单页按下「开始」，才记录学习区；
     * 之后只在「该清单页」和「课程详情页」内动作。
     * ------------------------------------------------------------------ */
    // 强制整页回到清单：SPA 内部跳转不会重新注入脚本，面板可能一直是残废状态
    hardReturn: function (why) {
      var st = this.load();
      var url = this.listTarget() || '';
      if (!url) { Logger.warn('没有记录清单地址，无法返回'); return false; }
      try {
        if (url.split('#')[0] === location.href.split('#')[0]) {
          Logger.warn('要返回的清单就是当前页，跳过刷新（避免自我刷新循环）');
          return false;
        }
      } catch (e) {}
      try { Credit.refresh(); } catch (e) {}      // 一门课结束 → 刷新学时看板
      try { Party.refreshStats(); } catch (e) {}  // 一门课结束 → 刷新党员专题进度
      Logger.ok('返回清单并重新加载页面（' + (why || '') + '）');
      this.listAt = Date.now();
      try {
        sessionStorage.setItem('lxq_return_v1', JSON.stringify({ t: Date.now(), why: why || '', from: location.pathname }));
      } catch (e) {}
      if (this.hook) { this.hook(url); return true; }
      try {
        if (location.href === url) {
          try { sessionStorage.setItem('lxq_self_reload_v1', '1'); } catch (e) {}
          SafeReload.do('回清单（已在清单页）');   // 受刷新闸约束
        } else {
          location.href = url;        // 整页跳转，脚本会重新注入
        }
        return true;
      } catch (e) {
        Logger.err('返回清单失败：' + e.message);
        return false;
      }
    },

    // 切换到指定阶段：点对应 Tab → 等渲染 → 重扫
    enterStage: function (stage) {
      if (stage !== 'req' && stage !== 'opt' && stage !== 'self') return false;
      this.stage = stage;
      this.optTried = false;
      this.stalled = 0;
      this.scrollTries = 0;
      this.scrollWaitUntil = 0;
      var st = this.load() || { items: [] };
      st.stage = stage;
      this.state = st;
      this.save();
      this.tabAt = 0;
      Logger.ok('切换到「' + (stage === 'opt' ? '选修课' : (stage === 'self' ? '网络自学课程' : '必修课')) + '」阶段');
      if (stage === 'self') { try { SelfStudy.sync(); } catch (e) {} }
      // 切换阶段必须真的落到对应清单页
      var target = '';
      if (stage === 'self') {
        target = location.origin + '/course';
      } else {
        var cur = location.pathname.match(/\/special\/([^\/?#]+)/);
        var saved = (this.load() || {}).classId || '';
        var cid = cur ? cur[1] : saved;
        if (cid) target = location.origin + '/special/' + cid;
        else target = location.origin + '/course';
      }
      if (target && location.href.split('?')[0] !== target.split('?')[0]) {
        this.navigate(target);
        return true;
      }
      // 由 ensureStageTab 在下一拍点击 Tab；这里立即尝试一次重扫
      this.builtAt = 0;
      return true;
    },

    markSelfDone: function () {
      if (this.selfDone) return;
      this.selfDone = true;
      Logger.ok('=== 网络自学已完成：' + SelfStudy.earned() + '/' + SelfStudy.target() + ' 学时 ===');
      Bus.emit('queue', '网络自学完成 ' + SelfStudy.earned() + '/' + SelfStudy.target() + ' 学时');
      Status.set('网络自学已完成');
    },

    // 当前阶段没有未完成课程时的统一处理：能转选修就转，返回 true 表示已转
    tryAutoOpt: function () {
      if (this.stage === 'opt') return false;
      if (!Config.get('autoOpt')) {
        Status.set('必修已完成，等待手动切换到选修');
        if (!this._autoOffLogged) {
          this._autoOffLogged = true;
          Logger.info('必修课已全部完成；「自动转选修」开关未开启，请点「切换→选修」继续');
        }
        return false;
      }
      if (this.optTried) return false;
      var tabs = this.tabInfo || this.findTabs();
      if (!tabs || !tabs.opt) {
        Logger.warn('没找到选修课 Tab，暂时无法自动转选修');
        return false;
      }
      this.optTried = true;
      Logger.ok('必修课已全部完成 → 自动转入选修课');
      this.enterStage('opt');
      var self = this;
      setTimeout(function () { try { self.resumeOnList(1); } catch (e) {} }, 1800);
      return true;
    },

    // 选修也学完时：按开关转精品课程（网络自学）
    tryAutoSelf: function () {
      if (this.stage !== 'opt') return false;   // 只有选修阶段学完才转精品课程
      if (!Config.get('autoSelf')) {
        if (!this._autoSelfOff) { this._autoSelfOff = true; Logger.info('必修+选修已全部完成；「自动学精品课程」开关未开启，需要时点「学习自学课程」'); }
        return false;
      }
      if (this.selfTried) return false;
      if (SelfStudy.reached()) { this.markSelfDone(); return false; }
      this.selfTried = true;
      Logger.ok('必修+选修已完成 → 自动转入「精品课程（网络自学）」，目标 ' + SelfStudy.target() + ' 学时');
      this.enterStage('self');
      return true;
    },

    // 全部课程学完：只输出一次，之后不再做任何课程操作
    markAllDone: function (why) {
      if (this.allDone) return;
      if (Config.get('autoSelf') && !SelfStudy.reached() && this.stage !== 'self') {
        Logger.info('必修+选修已达标，但网络自学还未满 ' + SelfStudy.target() + ' 学时，继续进入网络自学');
        this.selfTried = false;
        if (this.tryAutoSelf()) return;
      }
      this.allDone = true;
      var st = this.load() || { items: [] };
      st.allDone = true;
      st.allDoneAt = Date.now();
      this.state = st;
      this.save();
      var hs = Hours.read();
      Logger.ok('当前账号所有课程已学完（学时 ' + (hs.got != null ? hs.got + '/' + hs.total : '未知') +
        ' · 总进度 ' + (hs.percent != null ? hs.percent + '%' : '未知') + '）');
      if (why) Logger.info('判定依据：' + why);
      Bus.emit('queue', '当前账号所有课程已学完');
      Status.set('全部课程已学完');
      Bus.emit('alert', '当前账号所有课程已学完，自动化已停止');
    },

    // 记录专题班 id（必修/选修清单页），阶段切换时用
    setClassId: function (id) {
      if (!id) return;
      var st = this.load() || { items: [] };
      st.classId = id;
      this.state = st;
      this.save();
    },

    setArea: function () {
      var st = this.load() || { items: [], createdAt: Date.now() };
      st.area = location.href;
      st.listUrl = location.href;
      st.areaAt = Date.now();
      var mCid = location.pathname.match(/\/special\/([^\/?#]+)/);
      if (mCid) st.classId = mCid[1];          // 记住专题班 id，便于阶段切换跳回清单
      this.state = st;
      this.save();
      Logger.ok('学习区已锁定：' + location.pathname + (location.search ? location.search.slice(0, 40) : ''));
      return st.area;
    },

    inArea: function () {
      var st = this.load();
      if (!st || !st.area) return false;                 // 还没按过「开始」
      try {
        var a = new URL(st.area), b = new URL(location.href);
        if (a.origin !== b.origin) return false;
        if (b.pathname === a.pathname) return true;      // 就是锁定的清单页
        if (/\/detail\//i.test(b.pathname)) return true; // 课程详情/播放页
        if (this.stage === 'self' && /^\/course/i.test(b.pathname)) return true;  // 精品课程清单
        return false;
      } catch (e) { return false; }
    },

    // 当前阶段对应的清单页地址（网络自学 = /course）
    listTarget: function () {
      if (this.stage === 'self') return location.origin + '/course';
      var st = this.load();
      return (st && st.listUrl) || '';        // 没有记录就返回空，绝不回退成当前页
    },

    /* ---------------- 列表页判断与推进 ---------------- */
    isListPage: function () {
      if (this.stage === 'self') return /\/course/i.test(location.pathname);
      var st = this.load();
      if (!st || !st.listUrl) return true;
      try {
        var a = new URL(st.listUrl), b = new URL(location.href);
        return a.origin === b.origin && a.pathname === b.pathname;
      } catch (e) { return true; }
    },

    readHours: function () {
      return Hours.text();
    },

    finish: function () {
      if (this.finished) return;
      this.finished = true;
      var st = this.load();
      var total = st && st.items ? st.items.length : 0;
      var done = 0;
      if (st && st.items) st.items.forEach(function (i) { if (i.completed) done++; });
      var hrs = Hours.read();
      var hours = this.readHours();

      Logger.ok('=== 必修课已全部处理完毕：' + done + '/' + total + ' ===');
      if (hours) Logger.info('页面学时读数：' + hours);
      Status.set('必修课全部完成 ' + done + '/' + total + (hours ? ' · ' + hours : ''));
      Bus.emit('queue', '必修课 ' + done + '/' + total + ' 全部完成' + (hours ? ' · ' + hours : ''));
      if (done < total) Logger.warn('有 ' + (total - done) + ' 门未达成 100%，可能被平台限速或需人工确认');
      // 不关开关：保持待命，每 10 分钟复查一次，平台新增必修课后可自动接上
      this.finishedAt = Date.now();
      Bus.emit('alert', '必修课已全部完成（' + done + '/' + total + '），进入待命复查状态。');
    },

    /* 引擎在没有视频时调用：决定下一步做什么 */
    // 从课程页回到清单后的确定性动作：扫描 → 打开下一门未完成课程
    resumeOnList: function (tryNo) {
      tryNo = tryNo || 1;
      if (!Config.get('enabled')) return;
      if (!this.inArea()) return;
      if (!this.isListPage()) return;
      // 刚打开过课程就别重复点（续跑调度 1.5s / 5s 各一次，会重复）
      if (Date.now() - (this.navAt || 0) < 8000) return;

      var st = (this.stage === 'self') ? (this.buildFromSelf() || this.build(true))
                                       : (this.buildFromApi() || this.build(true));
      var n = (st && st.items) ? st.items.length : 0;
      if (!n) {
        if (tryNo <= 3) {
          Logger.info('清单还没渲染出课程，第 ' + tryNo + ' 次重试（2 秒后）');
          var self = this;
          setTimeout(function () { self.resumeOnList(tryNo + 1); }, 2000);
        } else {
          Logger.warn('多次重试仍扫不到课程，请确认停在必修课清单页');
        }
        return;
      }

      var doneN = 0;
      for (var i = 0; i < st.items.length; i++) { if (st.items[i].completed) doneN++; }
      Logger.ok('清单已重新扫描：' + n + ' 门，已完成 ' + doneN + ' 门');

      var it = this.next();
      if (!it) {
        if (this.tryAutoOpt()) return;      // 必修学完 → 按开关转选修
        if (this.tryAutoSelf()) return;     // 选修也学完 → 按开关转精品课程
        Logger.ok('清单里已没有未完成的课程');
        this.finish();
        return;
      }
      this.open(it);
    },

    step: function () {
      if (SingleTab.occupied()) return;

      // 连续失败冷却：多半是平台限流/CDN 会话失效，继续跑只会把课程全部误标跳过
      try {
        var cool = Number(sessionStorage.getItem('lxq_fail_cool_v1') || 0);
        if (cool > Date.now()) {
          var left = Math.ceil((cool - Date.now()) / 60000);
          Status.set('连续载入失败，冷却中（还剩 ' + left + ' 分钟）');
          return;
        }
      } catch (e) {}

      // 视频资源本身报错（如 error.code=4 源不可用）：重试多次仍不行就回清单并跳过该课
      try {
        var vErr = Video.find();
        if (vErr && vErr.error) {
          this.errTicks = (this.errTicks || 0) + 1;
          if (this.errTicks === 3) Logger.warn('视频资源报错（code=' + vErr.error.code + '），继续重试…');
          if (this.errTicks >= 8) {
            this.errTicks = 0;
            var stE = this.load() || {};
            var ckE = stE.currentKey;
            if (ckE && stE.items) {
              for (var ei = 0; ei < stE.items.length; ei++) {
                if (stE.items[ei].key !== ckE) continue;
                stE.items[ei].attempts = (stE.items[ei].attempts || 0) + 1;
                if (canMarkFailed(stE.items[ei])) {
                  stE.items[ei].skipped = true;
                  Logger.warn('「' + stE.items[ei].title.slice(0, 16) + '」视频资源不可用，已跳过');
                }
                break;
              }
              this.state = stE;
              this.save();
            }
            Logger.warn('视频资源报错，返回清单换课');
            this.navigate(this.listTarget());
            return;
          }
        } else {
          this.errTicks = 0;
        }
      } catch (e) {}
      if (this.allDone) {
        Status.set('全部课程已学完（等待新任务）');
        return;
      }
      // 不在学习区就什么都不做：登录后落在专题培训页时不会乱点
      if (!this.inArea()) {
        Status.set('不在学习区：请在正确的清单页点「开始」');
        return;
      }
      // 全部完成后进入低频复查：10 分钟内直接返回，之后重扫一次看有没有新课
      if (this.finished && this.finishedAt && Date.now() - this.finishedAt < 600000) return;
      if (this.finished) { this.finished = false; Logger.info('完成待命中，复查一次清单'); }
      if (Date.now() - this.navAt < 12000) return;      // 刚跳转，给页面加载时间
      if (Date.now() - this.listAt < 4000) return;      // 刚从课程页回到列表，等进度刷新

      var st = this.load();

      // 在课程详情页但不是清单页：说明进了课却没抓到视频
      var onDetail = /\/detail\//i.test(location.pathname);
      if (onDetail && !this.isListPage()) {
        // 页面还没加载完（播放器、m3u8 首次加载较慢）先不计时
        if (document.readyState !== 'complete') { return; }
        if (!this.noVideoAt) this.noVideoAt = Date.now();
        this.offTicks++;
        var waitMs = Date.now() - (this.noVideoAt || Date.now());
        if (this.offTicks >= 10 || waitMs > 75000) {
          this.offTicks = 0;
          this.noVideoAt = 0;
          // 判断是否为“课程不存在/已下线”的错误页
          var badPage = false;
          try {
            var bodyTxt = String((document.body && document.body.innerText) || '').slice(0, 400);
            badPage = /下线|删除|不存在|无法访问|500/.test(bodyTxt);
          } catch (e) {}

          if (badPage && st.items && st.items.length) {
            var cur = null;
            for (var bi = 0; bi < st.items.length; bi++) {
              if (!st.items[bi].completed && !st.items[bi].skipped) { cur = st.items[bi]; break; }
            }
            if (cur) {
              cur.skipped = true;
              cur.attempts = 99;
              this.save();
              Logger.warn('「' + cur.title.slice(0, 16) + '」页面报错（已下线/删除），跳过这门课');
            }
          } else {
            Logger.warn('课程页长时间没有视频，返回清单重选');
            try {
              var fc = Number(sessionStorage.getItem('lxq_fail_seq_v1') || 0) + 1;
              sessionStorage.setItem('lxq_fail_seq_v1', String(fc));
              if (fc >= 3) {
                sessionStorage.setItem('lxq_fail_cool_v1', String(Date.now() + 10 * 60000));
                sessionStorage.setItem('lxq_fail_seq_v1', '0');
                Logger.warn('连续 ' + fc + ' 门课载入失败，冷却 10 分钟（多半是平台限流）');
              }
            } catch (e) {}
            // 记录失败次数：连续两次无法播放就跳过这门课，避免死循环
            var ck = st.currentKey;
            if (ck && st.items) {
              for (var ci = 0; ci < st.items.length; ci++) {
                if (st.items[ci].key !== ck) continue;
                st.items[ci].attempts = (st.items[ci].attempts || 0) + 1;
                if (canMarkFailed(st.items[ci])) {
                  st.items[ci].skipped = true;
                  Logger.warn('「' + st.items[ci].title.slice(0, 16) + '」两次都无法播放，已跳过');
                }
                break;
              }
              this.state = st;
              this.save();
            }
          }
          this.navigate(this.listTarget());
        }
        return;
      }
      this.offTicks = 0;

      // 虚拟滚动收集进行中：等这一屏渲染 → 合并 → 再走下一屏
      if (this.harvest) {
        if (Date.now() < (this.scrollWaitUntil || 0)) return;
        if (this.harvestStep()) return;
        // 收集结束，落到下面正常扫描
      }

      // 刚滚动过，等懒加载渲染完再扫
      if (this.scrollWaitUntil && Date.now() < this.scrollWaitUntil) return;

      // 先确保停在当前阶段对应的标签页
      if (this.ensureStageTab()) return;

      if (this.stage === 'self') {
        if (!(SelfStudy._list && SelfStudy._list.length) && !this._selfSyncing) {
          this._selfSyncing = true;
          var selfq = this;
          SelfStudy.sync().then(function () {
            selfq._selfSyncing = false;
            selfq.builtAt = 0;
            try { selfq.resumeOnList(1); } catch (e) {}
          }).catch(function () { selfq._selfSyncing = false; });
          return;
        }
        var ss = this.buildFromSelf();
        if (!ss || !ss.items.length) {
          if (!this._selfWait) {
            this._selfWait = true;
            Logger.info('等待精品课程列表加载…');
            var selfs = this;
            setTimeout(function () { selfs._selfWait = false; try { selfs.resumeOnList(1); } catch (e) {} }, 3000);
          }
          return;
        }
        var item2 = this.next();
        if (item2) { this.open(item2); return; }
        // 本批学完：学时达标就收尾，否则换分类继续
        if (SelfStudy.reached()) {
          Logger.ok('网络自学已完成：' + SelfStudy.earned() + '/' + SelfStudy.target() + ' 学时');
          this.markSelfDone();
          return;
        }
        // 清单跑完但学时没到：把之前跳过的全部放出来重试一轮（只重试一次）
        try {
          var stR2 = this.load() || {};
          var sk = (stR2.items || []).filter(function (i) { return i.skipped && !i.completed; });
          if (sk.length && !this._retriedSkipped) {
            sk.forEach(function (i) { i.skipped = false; i.attempts = 0; });
            this._retriedSkipped = true;
            this.state = stR2;
            this.save();
            Logger.ok('学时未达标 → 放回 ' + sk.length + ' 门此前跳过的课程，重试一轮');
            this.builtAt = 0;
            return;
          }
        } catch (e) {}

        if (!SelfStudy.nextCategory()) {
          Logger.warn('精品课程各分类都已学完，但学时未达 ' + SelfStudy.target() + '，请人工确认');
          return;
        }
        this.builtAt = 0;
        return;
      }

      var sApi = this.buildFromApi();
      var s = sApi || this.build(true);
      if (!s || !s.items || !s.items.length) {
        Logger.warn('未识别到课程条目。请点面板「扫清单」导出结构，按 README 调整识别规则。');
        return;
      }

      // Tab 上标注了门数就用来核对（虚拟滚动会漏挂载）
      var expect = (this.tabInfo && this.tabInfo.reqCount) || 0;
      if (s.fromApi) {
        expect = 0;                       // 接口数据是完整清单，不再需要滚动补齐
      }
      if (expect && s.items.length < expect) {
        if (!this.harvest && (this.harvestRuns || 0) < 2) {
          this.harvestRuns = (this.harvestRuns || 0) + 1;
          this.startHarvest(expect);
          return;
        }
        if (!this.harvest) {
          Logger.info('清单标注 ' + expect + ' 门，已收集 ' + s.items.length +
            ' 门（虚拟滚动未挂载的部分无法获取，按已收集的继续）');
        }
      } else {
        this.harvestRuns = 0;
        this.scrollTries = 0;
        this.scrollWaitUntil = 0;
      }
      var item = this.next();
      if (!item) {
        // ① 学时/总进度已达标 → 全部学完，收尾
        if (Hours.done()) {
          // 必修+选修已经达标，但网络自学（每年 50 学时）可能还没完成
          if (this.stage !== 'self' && Config.get('autoSelf') && !SelfStudy.reached()) {
            this.selfTried = false;
            if (this.tryAutoSelf()) return;
          }
          this.markAllDone('学时或总进度已达标');
          return;
        }

        var total = s.items.length, doneN = 0;
        s.items.forEach(function (i) { if (i.completed) doneN++; });
        if (doneN >= total) {
          var tabs0 = this.tabInfo || this.findTabs();
          // ② 必修学完但还没达标 → 按开关决定是否转选修
          if (this.tryAutoOpt()) return;
          if (this.tryAutoSelf()) return;     // 选修也学完 → 转精品课程
          // ③ 选修也满了但学时没达标 → 停手等人工
          Logger.warn('当前阶段课程已全部完成，但学时仍未达标（' +
            (Hours.read().got != null ? Hours.read().got + '/' + Hours.read().total : '未知') +
            '），请人工确认是否有其他必修要求');
          this.finish();
          return;
        }
        // 没课可进但也没完成：多半是平台进度没刷新，等几轮再说，别急着关开关
        this.stalled = (this.stalled || 0) + 1;
        Status.set('待推进：' + doneN + '/' + total + '（等待进度刷新，第 ' + this.stalled + ' 轮）');
        if (this.stalled % 3 === 1) {          // 每 3 轮提示一次，不关开关
          Logger.info('暂无可进入的课（' + doneN + '/' + total + '），继续等待平台刷新进度（不会自行停止）');
        }
        return;
      }
      this.stalled = 0;
      this.open(item);
    },

    /* ---------------- 分类报告：必修/选修 × 已学/未学 ---------------- */
    report: function () {
      var cards = this.collect();
      var rows = cards.map(function (c, i) {
        var kind = c.kind === 'req' ? '必修' : c.kind === 'opt' ? '选修' : '未标注';
        var status = c.done ? '已完成' : (c.percent != null && c.percent > 0 ? '学习中' : '未开始');
        return {
          no: i + 1,
          title: c.title,
          kind: kind,
          status: status,
          percent: c.percent,
          done: !!c.done,
          href: c.href
        };
      });
      var stat = {
        total: rows.length,
        req: rows.filter(function (r) { return r.kind === '必修'; }).length,
        opt: rows.filter(function (r) { return r.kind === '选修'; }).length,
        unknown: rows.filter(function (r) { return r.kind === '未标注'; }).length,
        done: rows.filter(function (r) { return r.done; }).length,
        doing: rows.filter(function (r) { return !r.done && r.percent > 0; }).length,
        todo: rows.filter(function (r) { return !r.done && !(r.percent > 0); }).length
      };
      return { stat: stat, rows: rows };
    },

    // 供人眼核对的纯文本表格（可复制出来发给我）
    reportText: function () {
      var r = this.report();
      if (!r.rows.length) return '未识别到任何课程条目';
      var lines = [];
      lines.push('课程清单（共 ' + r.stat.total + ' 条）：必修 ' + r.stat.req +
        ' / 选修 ' + r.stat.opt + (r.stat.unknown ? ' / 未标注 ' + r.stat.unknown : '') +
        '；已完成 ' + r.stat.done + '，学习中 ' + r.stat.doing + '，未开始 ' + r.stat.todo);
      lines.push('---');
      r.rows.forEach(function (x) {
        lines.push((x.no < 10 ? ' ' : '') + x.no + '. [' + x.kind + '] ' + x.status +
          (x.percent != null ? '(' + x.percent + '%)' : '') + '  ' + x.title);
      });
      return lines.join('\n');
    },

    /* ---------------- 诊断快照 ---------------- */
    snapshot: function () {
      var st = this.load();
      var cards = this.collect();
      return {
        url: location.href,
        title: document.title,
        listUrl: st ? st.listUrl : null,
        hours: this.readHours(),
        queue: st ? st.items : null,
        cards: cards.slice(0, 40),
        candidateCount: cards.length,
        // 页面上所有带“必修/选修”字样的短文本，用来定位分区标题
        kindMarks: (function () {
          var out = [];
          var all = document.querySelectorAll('body *');
          for (var i = 0; i < all.length && out.length < 20; i++) {
            var t = txt(all[i]);
            if (t && t.length <= 20 && /必修|选修/.test(t) && all[i].children.length <= 2) {
              out.push({ text: t, tag: all[i].tagName, cls: String(all[i].className).slice(0, 60) });
            }
          }
          return out;
        })()
      };
    }
  };

  /* ------------------------------------------------------------------ *
   * 倍速控制
   *   HTMLMediaElement.playbackRate 在 Chromium 里的可用区间是 0.0625 ~ 16。
   *   平台播放器常在 loadstart / play / seeking 等时机把自己写回 1x，
   *   所以这里把实例上的 playbackRate 换成一个「带纠偏的访问器」：
   *   任何写入先落到原生 setter，如果不符合目标值就立刻改回目标值。
   * ------------------------------------------------------------------ */
  var RATE_MAX = 3;                     // 实测 3x 安全，最高开放到 3x
  var RATE_MIN = 0.1;

  var RateLock = {
    want: 1,
    lockAt: 0,          // 本次上锁时间：用于区分“初始化回写”和“平台干预”

    clamp: function (r) {
      r = Number(r);
      if (!isFinite(r) || r <= 0) r = 1;
      return Math.max(RATE_MIN, Math.min(RATE_MAX, Math.round(r * 100) / 100));
    },
    // 平台不允许倍速：立刻恢复 1x 并关掉倍速锁，之后不再干预。
    // 不设冷却——用户想再试，手动调倍速即可。
    surrender: function (why) {
      this.lockAt = 0;
      this.want = 1;                 // 先改目标值，否则自己的 setter 会把它纠回原倍速
      var v = null;
      try { v = Video.find(); } catch (e) {}
      try { if (v) v.playbackRate = 1; } catch (e) {}
      Config.patch({ rate: 1, lockRate: false });
      Logger.warn('该课程不允许倍速播放：' + why);
      Logger.ok('已自动恢复 1x 正常播放，倍速锁已关闭（想再试可手动调倍速）');
      Bus.emit('alert', '平台不允许该课程倍速播放，已恢复 1x。');
    },

    apply: function (v, rate) {
      if (!v) return;
      var want = this.clamp(rate);
      if (want > 1 && !this.lockAt) this.lockAt = Date.now();
      var before = this.want;
      this.want = want;

      if (!Config.get('lockRate')) {
        if (Math.abs((v.playbackRate || 1) - want) > 0.01) {
          try { v.playbackRate = want; } catch (e) {}
        }
        return;
      }

      this.install(v);
      if (Math.abs((v.playbackRate || 1) - want) > 0.01) {
        try { v.playbackRate = want; } catch (e) {}
      }
      try { if (Math.abs((v.defaultPlaybackRate || 1) - want) > 0.01) v.defaultPlaybackRate = want; } catch (e) {}
      // 高倍速下关掉音调补偿，省一点 CPU（本来也静音了）
      try { if (typeof v.preservesPitch === 'boolean') v.preservesPitch = want <= 2; } catch (e) {}

      // 首次设定后回读一次，确认浏览器/平台是否真的接受了
      var actual = Number(v.playbackRate) || 1;
      if (Math.abs(actual - want) > 0.05 && before !== want) {
        Logger.warn('倍速设不上去：目标 ' + want + 'x，实际 ' + actual + 'x（可能是浏览器上限或播放器强制回写）');
      }
      if (before !== want) Logger.ok('倍速 → ' + want + 'x' + (Config.get('lockRate') ? '（已锁定）' : ''));
    },
    install: function (v) {
      if (!v || v.__lxqRateLocked) return;
      var d;
      try { d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate'); } catch (e) { d = null; }
      if (!d || typeof d.get !== 'function' || typeof d.set !== 'function') return;
      var self = this;
      try {
        Object.defineProperty(v, 'playbackRate', {
          configurable: true,
          enumerable: true,
          get: function () { return d.get.call(this); },
          set: function (x) {
            try { d.set.call(this, x); } catch (e) { return; }
            if (!Config.get('lockRate')) return;                   // 用户已关锁，放行
            if (Math.abs(Number(x) - self.want) <= 0.01) return;    // 我们自己写的，不管
            var now = Date.now();

            // 播放器/换章/切清晰度都会把倍速重置成 1x —— 一律静默纠回。
            // 只有平台明确弹窗警告时才降速（见弹窗拦截处），这里绝不投降。
            // 300ms 节流防自激；但窗口内的写入不能丢，安排一次延后校正，保证最终是目标倍速
            if (now - (self._lastFix || 0) < 300) {
              var el = this;
              if (!el.__lxqFixTimer) {
                el.__lxqFixTimer = setTimeout(function () {
                  el.__lxqFixTimer = null;
                  try { d.set.call(el, self.want); } catch (e) {}
                  self._lastFix = Date.now();
                }, 320);
              }
              return;
            }
            self._lastFix = now;
            try { d.set.call(this, self.want); } catch (e) {}
          }
        });
        v.__lxqRateLocked = true;
        Logger.ok('倍速锁已挂到 video 实例');
      } catch (e) {
        Logger.warn('倍速锁安装失败：' + e.message);
      }
    }
  };

  /* ------------------------------------------------------------------ *
   * 播放引擎
   * ------------------------------------------------------------------ */
  var Engine = {
    timer: null,
    video: null,
    lastT: -1,
    stallTicks: 0,
    startedAt: 0,
    ticks: 0,
    allDoneChecks: 0,
    harvest: null,
    harvestRuns: 0,
    endTicks: 0,
    doneSince: 0,          // 本章进度刚到 100% 的时刻
    doneTitle: '',
    lastChapterTitle: '',
    loopCount: 0,
    chapterRouted: false,
    lastEventTick: 0,
    noVideoTicks: 0,
    lastUrl: location.href,
    nextFired: false,

    ensure: function () {
      if (this.timer) return;
      var self = this;
      this.timer = setInterval(function () { self.tick(); }, 1000);
      this.tick();
    },
    kick: function () {
      this.video = null;
      this.stallTicks = 0;
      this.lastT = -1;
      this.nextFired = false;
      this.ensure();
      this.tick();
    },

    tick: function () {
      if (!Config.get('enabled')) { Status.set('已暂停（开关关闭）'); return; }
      if (SingleTab.occupied()) { Status.set('另一标签页正在运行'); return; }
      if (Queue.allDone) { Status.set('全部课程已学完'); return; }
      SingleTab.beat();
      this.ticks++;
      if (!this.startedAt) this.startedAt = Date.now();

      if (this.lastUrl !== location.href) {
        this.lastUrl = location.href;
        this.chapterRouted = false;
        this.loopCount = 0;
        // 记住详情页前缀，方便后续直接拼 URL
        try {
          var dm = location.pathname.match(/^(\/[^/]*?(?:detail|course|study)\b[^/]*)\/[A-Za-z0-9_-]{8,}\b/);
          if (dm) Queue.detailBase = location.origin + dm[1] + '/';
        } catch (e) {}
        this.video = null;
        this.stallTicks = 0;
        this.lastT = -1;
        this.nextFired = false;
        Logger.info('页面切换：' + location.href.slice(0, 90));
      }
      var maxMin = Number(Config.get('maxMinutes') || 0);
      if (maxMin > 0 && Date.now() - this.startedAt > maxMin * 60000) {
        Config.patch({ enabled: false });
        Logger.warn('达到时间上限 ' + maxMin + ' 分钟，已自动停止');
        return;
      }

      Dialog.scan();

      var v = Video.find();
      if (!v) {
        this.video = null;
        this.stallTicks = 0;
        this.noVideoTicks = (this.noVideoTicks || 0) + 1;
        Status.set('当前页无视频，处理课程队列…');
        // 先给播放器 6 秒加载时间，超时再让队列接管（避免课程页刚打开就跳走）
        // 页面上压根没有 video 元素时不必等满 6 秒，3 秒就交给队列
        var need = document.querySelector('video') ? 6 : 3;
        if (this.noVideoTicks >= need) {
          this.noVideoTicks = 0;
          Queue.step();
        }
        return;
      }
      this.noVideoTicks = 0;

      if (v !== this.video) {
        this.video = v;
        this.stallTicks = 0;
        this.lastT = -1;
        this.nextFired = false;
        this.hook(v);
        Logger.ok('锁定视频源：' + String(v.currentSrc || v.src || '(内联)').slice(-48));
      }

      // 静音 / 音量
      var wantMute = !!Config.get('mute');
      try { if (v.muted !== wantMute) v.muted = wantMute; } catch (e) {}
      if (!wantMute && v.volume === 0) { try { v.volume = 1; } catch (e) {} }

      // 倍速：每拍对一次，平台回写成 1x 也会被访问器当场纠回来
      RateLock.apply(v, Number(Config.get('rate') || 1));

      // 一旦有视频在正常推进，清零连续失败计数
      try {
        if (v && !v.paused && Number(v.currentTime) > 3 && Number(v.duration) > 0) {
          if (Number(sessionStorage.getItem('lxq_fail_seq_v1') || 0) !== 0) sessionStorage.setItem('lxq_fail_seq_v1', '0');
        }
      } catch (e) {}

      // 自动播放
      if (v.paused && Config.get('autoplay')) {
        this.pauseTicks = (this.pauseTicks || 0) + 1;
        if (this.pauseTicks >= 5) {
          this.pauseTicks = 0;
          Logger.warn('检测到持续暂停，强制恢复播放（关闭 DevTools/窗口遮挡后常见）');
        }
        this.tryPlay(v);
      } else {
        this.pauseTicks = 0;
      }

      // 卡死检测
      var t = Number(v.currentTime) || 0;
      if (!v.paused && !v.ended && Math.abs(t - this.lastT) < 0.05) {
        this.stallTicks++;
        var limit = Number(Config.get('stallTimeout') || 20);
        if (this.stallTicks === limit) {
          this.recoverCount = (this.recoverCount || 0) + 1;
          Logger.warn('播放停滞 ' + this.stallTicks + ' 秒，执行恢复（第 ' + this.recoverCount + ' 次）');
          if (this.recoverCount >= 3) {
            // 反复卡死多半是资源不可用：标记跳过并回当前阶段清单
            this.recoverCount = 0;
            try {
              var stR = Queue.load() || {};
              var ckR = stR.currentKey;
              if (ckR && stR.items) {
                for (var ri = 0; ri < stR.items.length; ri++) {
                  if (stR.items[ri].key !== ckR) continue;
                  stR.items[ri].attempts = (stR.items[ri].attempts || 0) + 1;
                  if (canMarkFailed(stR.items[ri])) {
                    stR.items[ri].skipped = true;
                    Logger.warn('「' + stR.items[ri].title.slice(0, 16) + '」反复卡死，已跳过');
                  }
                  break;
                }
                Queue.state = stR;
                Queue.save();
              }
            } catch (e) {}
            Logger.warn('本课反复卡死，返回清单换课');
            Queue.navigate(Queue.listTarget());
            return;
          }
          this.recover(v);
        }
      } else {
        this.stallTicks = 0;
      }
      this.prevT = this.lastT;        // 上一拍的位置，用于识别“跳回开头”
      this.lastT = t;

      // 每 5 拍巡检：章节全部完成就回清单（不依赖播放器触发 ended）
      if (this.ticks % 5 === 0) {
        try {
          var chAll = Chapter.items();
          if (chAll.length) {
            var allDone = true;
            for (var ai2 = 0; ai2 < chAll.length; ai2++) { if (!chAll[ai2].done) { allDone = false; break; } }
            if (allDone) {
              this.allDoneChecks++;
              if (this.allDoneChecks === 1) Logger.info('本课章节已全部 100%，稍候返回清单');
              if (this.allDoneChecks >= 3) {
                this.allDoneChecks = 0;
                Logger.ok('本课章节已全部完成 → 返回清单继续下一门');
                if (Queue.hardReturn('章节全部完成')) return;
              }
            } else {
              this.allDoneChecks = 0;
            }
          }
        } catch (e) {}
      }

      // 播放器自动循环（不触发 ended）检测：播放位置从片尾跳回开头
      if (this.prevT > 5 && t < this.prevT - Math.max(15, (Number(v.duration) || 0) * 0.5)) {
        this.loopCount++;
        Logger.warn('播放位置回到开头（第 ' + this.loopCount + ' 次），可能被设置为自动循环');
        if (this.loopCount >= 2) {
          this.loopCount = 0;
          Logger.ok('本课在反复循环播放 → 返回清单继续下一门');
          if (Queue.hardReturn('循环播放')) return;
        }
      }

      // 进度满即切：章节进度会先于片尾到 100%，满后等 3 秒（留给平台上报）再切
      if (Date.now() - (this.switchAt || 0) > 10000) {
        var actD = null;
        try { actD = Chapter.activeItem(); } catch (e) { actD = null; }
        if (actD && actD.done) {
          if (this.doneTitle !== actD.title) {
            this.doneTitle = actD.title;
            this.doneSince = Date.now();
            Logger.info('本章进度已达 100%，3 秒后切换');
          }
          if (Date.now() - this.doneSince >= 3000) {
            var pendD = null;
            try { pendD = Chapter.firstPending(); } catch (e) { pendD = null; }
            if (pendD && pendD.el !== actD.el) {
              this.switchAt = Date.now();
              Logger.ok('切到未完成章节：「' + pendD.title.slice(0, 16) + '」（' +
                (pendD.percent != null ? pendD.percent + '%' : '进度未知') + '）');
              safeClick(pendD.el);
              setTimeout(function () { try { Engine.kick(); } catch (e) {} }, 2000);
              return;
            }
            if (!pendD) {
              this.switchAt = Date.now();
              Logger.ok('本课章节已全部 100% → 返回清单继续下一门');
              if (Queue.hardReturn('章节全部完成')) return;
            }
          }
        } else {
          this.doneSince = 0;
          this.doneTitle = '';
        }
      }

      // 章节变化时重置片尾计数：SPA 切章节常复用同一个 video 元素
      if (this.ticks % 5 === 0) {
        try {
          var actNow = Chapter.activeItem();
          var actTitle = actNow ? actNow.title : '';
          if (actTitle !== this.lastChapterTitle) {
            this.lastChapterTitle = actTitle;
            this.endTicks = 0;
            this.nextFired = false;
          }
        } catch (e) {}
      }

      // 进入课程后：当前章节若已学完，跳到第一个未完成章节（避免整集重播）
      if (!this.chapterRouted) {
        var chs = Chapter.items();
        if (chs.length) {
          var act = null, pend = null, ci;
          for (ci = 0; ci < chs.length; ci++) { if (chs[ci].active) { act = chs[ci]; break; } }
          for (ci = 0; ci < chs.length; ci++) { if (!chs[ci].done) { pend = chs[ci]; break; } }
          this.chapterRouted = true;
          if (pend && (!act || act.done) && !pend.active) {
            Logger.ok('当前章节「' + (act ? act.title.slice(0, 16) : '未知') + '」已学完，待切换 →「' +
              pend.title.slice(0, 16) + '」（' + (pend.percent != null ? pend.percent + '%' : '进度未知') + '）');
            // 实际点击统一由下面的“进度满即切”执行（带 10 秒冷却，避免重复点击）
          }
          if (act && !act.done) {
            Logger.info('从上次位置继续：「' + act.title.slice(0, 18) + '」（' +
              (act.percent != null ? act.percent + '%' : '进度未知') + '）');
          }
          if (!act && pend) {
            Logger.info('页面默认不在任何未完成章节上，仍按未完成章节继续：「' + pend.title.slice(0, 18) + '」');
          }
        }
      }

      // 倍速警告：只在开锁且确实在提速时扫，避免无谓开销
      if (Config.get('lockRate') && Number(Config.get('rate') || 1) > 1) {
        try {
          var tips = document.querySelectorAll('[role="alert"],[role="dialog"],[class*="message"],[class*="toast"],[class*="notice"],[class*="modal"],[class*="dialog"]');
          for (var ti = 0; ti < tips.length; ti++) {
            var tipTxt = txt(tips[ti]);
            if (!tipTxt || tipTxt.length > 120) continue;
            var rm = tipTxt.match(/正常倍速|异常倍速|请勿加速|播放速度异常|速度过快|倍速播放/);
            if (rm) { RateLock.surrender('页面提示「' + rm[0] + '」'); break; }
          }
        } catch (e) {}
      }


      // 结尾兜底：有的播放器既不派发 ended，切章节时 video 元素又不换，
      // 所以不能只用一次性标志，改为“持续停在片尾就推进”
      var dur = Number(v.duration) || 0;
      var atEnd = dur > 5 && (dur - t) <= 2;
      if (atEnd) {
        this.endTicks = (this.endTicks || 0) + 1;
        // 第 3 秒开始尝试；之后每 8 秒再试一次，避免错过
        if (this.endTicks === 3 || (this.endTicks > 3 && this.endTicks % 8 === 0)) {
          Logger.ok('播放已停在片尾（' + this.endTicks + ' 秒），主动推进下一步');
          Navigator.next();
        }
      } else {
        this.endTicks = 0;
        // 离开片尾后重新武装一次性标志，供其他逻辑使用
        if (this.nextFired) {
          this.nextFired = false;
        }
      }

      var chTxt = (this.ticks % 10 === 0) ? Chapter.text() : '';
      var st = v.paused ? (v.ended ? '本节已播完' : '暂停中') : '播放中';
      var eta = ETA.read(v);
      Status.set(st + ' ' + fmt(t) + '/' + fmt(dur) + ' · ' + (v.playbackRate || 1).toFixed(1) + 'x' +
        (eta.section ? ' · 本节剩 ' + eta.section : '') +
        (eta.course ? ' · 本课剩 ' + eta.course : '') +
        (chTxt ? ' · ' + chTxt : ''));
    },

    hook: function (v) {
      if (v.__lxqHooked) return;
      v.__lxqHooked = true;
      // 先装倍速锁，再挂事件；顺序反了会被播放器初始化时的 setter 抢先写回
      if (Config.get('lockRate')) RateLock.install(v);

      // 新课程页的播放器初始化会把倍速重置成 1x：
      // 视频元素一出现就立刻校正一次，不等下一次 tick
      try { if (Config.get('enabled')) RateLock.apply(v, Config.get('rate')); } catch (e) {}
      // 播放器 ready/开始播放时再校正（只在本页前 2 分钟内，避免和平台无限拉锯）
      (function () {
        var t0 = Date.now();
        ['loadedmetadata', 'durationchange', 'canplay', 'playing'].forEach(function (ev) {
          v.addEventListener(ev, function () {
            if (!Config.get('enabled')) return;
            if (Date.now() - t0 > 120000) return;
            try { RateLock.apply(v, Config.get('rate')); } catch (e) {}
          });
        });
      })();
      var self = this;
      v.addEventListener('ended', function () {
        if (!Config.get('enabled')) return;
        Logger.ok('收到 ended 事件，进入下一节');
        self.nextFired = true;
        Navigator.next();
      });
      v.addEventListener('error', function () {
        Logger.err('视频元素报错：' + (v.error && v.error.code));
        self.recover(v);
      });
      v.addEventListener('pause', function () {
        // 关闭 DevTools / 窗口被遮挡 / 最小化 时，站点播放器常会主动暂停；
        // 分三次尝试恢复，避免一次没抢过它
        [1200, 3500, 7000].forEach(function (ms) {
          setTimeout(function () {
            if (!Config.get('enabled') || !Config.get('autoplay')) return;
            if (v.paused && !v.ended) self.tryPlay(v);
          }, ms);
        });
      });

      // 可见性变化（真实事件仍会派发）：立刻尝试续播
      try {
        document.addEventListener('visibilitychange', function () {
          if (!Config.get('enabled') || !Config.get('autoplay')) return;
          [0, 800, 2500].forEach(function (ms) {
            setTimeout(function () {
              if (v.paused && !v.ended) self.tryPlay(v);
              try { RateLock.apply(v, Config.get('rate')); } catch (e) {}
            }, ms);
          });
        });
        window.addEventListener('blur', function () {
          if (!Config.get('enabled') || !Config.get('autoplay')) return;
          setTimeout(function () { if (v.paused && !v.ended) self.tryPlay(v); }, 1000);
        });
      } catch (e) {}

      // 关键：窗口在后台/锁屏时 setInterval 会被降频到每分钟一次，
      // 而 timeupdate 由播放器自己驱动，不受定时器降频影响
      v.addEventListener('timeupdate', function () {
        if (!Config.get('enabled')) return;
        var now = Date.now();
        if (now - self.lastEventTick < 900) return;
        self.lastEventTick = now;
        self.tick();
      });
    },

    tryPlay: function (v) {
      var p = null;
      try { p = v.play(); } catch (e) { p = null; }
      if (p && typeof p.catch === 'function') {
        p.catch(function () {
          if (Video.clickOverlay()) Logger.info('浏览器拦截自动播放，已点击播放器遮罩');
        });
      } else if (!p) {
        Video.clickOverlay();
      }
    },

    recover: function (v) {
      var t = Number(v.currentTime) || 0;
      if (this.stallTicks > 0 && this.stallTicks % 60 === 0) {
        // 每卡 60 秒才允许刷新页面一次，且限制一小时 3 次
        try {
          var guard = JSON.parse(sessionStorage.getItem(RELOAD_KEY) || '{"n":0,"t":0}');
          if (Date.now() - guard.t > 3600000) { guard = { n: 0, t: Date.now() }; }
          if (guard.n < 3) {
            guard.n++;
            sessionStorage.setItem(RELOAD_KEY, JSON.stringify(guard));
            Logger.warn('多次恢复失败，刷新页面（本小时第 ' + guard.n + ' 次）');
            try { sessionStorage.setItem('lxq_self_reload_v1', '1'); } catch (e) {}
            SafeReload.do('多次恢复失败');
            return;
          }
        } catch (e) {}
      }
      try {
        v.load();
        v.currentTime = t;
        var p = v.play();
        if (p && p.catch) p.catch(function () {});
        Logger.ok('已重载视频并续播 @' + fmt(t));
      } catch (e) {
        Logger.err('恢复失败：' + e.message);
      }
      this.stallTicks = 0;
      this.lastT = -1;
    }
  };

  /* ------------------------------------------------------------------ *
   * 保活：可见性伪装 + 输入抖动
   * ------------------------------------------------------------------ */
  var Guard = {
    init: function () {
      var pd = PAGE.document || document;
      try {
        Object.defineProperty(pd, 'visibilityState', { get: function () { return 'visible'; }, configurable: true });
        Object.defineProperty(pd, 'hidden', { get: function () { return false; }, configurable: true });
      } catch (e) {}
      try { pd.hasFocus = function () { return true; }; } catch (e) {}

      setInterval(function () {
        if (!Config.get('enabled') || !Config.get('idleJitter')) return;
        try {
          var o = { bubbles: true, cancelable: true, view: window };
          document.dispatchEvent(new MouseEvent('mousemove', {
            bubbles: true, cancelable: true, view: window,
            clientX: 120 + Math.floor(Math.random() * 400),
            clientY: 120 + Math.floor(Math.random() * 300)
          }));
          window.dispatchEvent(new Event('focus'));
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
          document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Shift', code: 'ShiftLeft', bubbles: true }));
        } catch (e) {}
      }, 30000);
    }
  };

  /* ------------------------------------------------------------------ *
   * 进度接口留痕
   * ------------------------------------------------------------------ */
  var Net = {
    hits: [],
    seen: {},
    captures: [],                                   // 接口响应体（用于摸清站点数据结构）
    CAP_RE: /\/api\//,                              // 抓所有接口，避免漏掉清单接口
    urls: [],                                        // 所有出现过的接口地址（去重）
    capture: function (url, text, reqBody) {
      try {
        var u = String(url);
        if (!this.CAP_RE.test(u)) return;
        if (this.urls.indexOf(u.split('?')[0]) === -1) this.urls.push(u.split('?')[0]);
        if (String(text).length < 2) return;              // 空响应不存
        if (this.captures.length >= 25) this.captures.shift();
        this.captures.push({
          url: u.slice(0, 240),
          at: new Date().toISOString(),
          reqBody: reqBody ? String(reqBody).slice(0, 600) : '',
          len: String(text).length,
          body: String(text).slice(0, 200000)
        });
        Logger.dbg('已抓取接口响应：' + String(url).split('?')[0].slice(-40) + '（' + String(text).length + ' 字节）');
      } catch (e) {}
    },
    // 用站点自己的 token 直接调接口（token 在 localStorage.userState 里）
    authHeaders: function () {
      try {
        var u = JSON.parse(localStorage.getItem('userState') || '{}');
        var tok = (u.token || {}).access_token || '';
        var app = (JSON.parse(localStorage.getItem('publicConfig') || '{}')).id || '';
        if (!tok) return null;
        return {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + tok,
          'x-tenant-id': 'nmg',
          'x-device-id': 'Web',
          'x-app-id': app,
          'x-client-id': app
        };
      } catch (e) { return null; }
    },

    userId: function () {
      try { return (JSON.parse(localStorage.getItem('userState') || '{}').userInfo || {}).id || ''; } catch (e) { return ''; }
    },

    api: function (path, body) {
      var h = this.authHeaders();
      if (!h) return Promise.reject(new Error('没有 token'));
      return fetch(location.origin + path, {
        method: 'POST', headers: h, body: JSON.stringify(body || {})
      }).then(function (r) { return r.json(); });
    },

    saveCaptures: function () {
      var data = { url: location.href, at: new Date().toISOString(), count: this.captures.length, captures: this.captures };
      var name = 'lxq-api-' + (/detail/.test(location.pathname) ? 'course' : 'list') + '-' +
        new Date().toISOString().slice(11, 19).replace(/:/g, '') + '.json';
      try {
        var b = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
        var u = URL.createObjectURL(b);
        var a = document.createElement('a');
        a.href = u; a.download = name;
        (document.body || document.documentElement).appendChild(a);
        a.click();
        setTimeout(function () { try { a.remove(); URL.revokeObjectURL(u); } catch (e) {} }, 3000);
        Logger.ok('接口数据已导出：' + name + '（' + this.captures.length + ' 条）');
      } catch (e) { Logger.warn('导出失败：' + e.message); }
      return name;
    },
    PAT: /(progress|study|learn|heartbeat|playrecord|playlog|duration|courseware|schedule|report)/i,
    init: function () {
      var self = this;
      try {
        var of = PAGE.fetch;
        if (of && !of.__lxq) {
          var nf = function (input, init) {
            var url0 = '';
            try {
              url0 = typeof input === 'string' ? input : (input && input.url) || '';
              if (url0 && self.PAT.test(url0)) self.record('fetch', url0, init && init.body);
            } catch (e) {}
            var pr = of.apply(this, arguments);
            try {
              if (url0 && self.CAP_RE.test(url0) && pr && pr.then) {
                var body0 = init && init.body ? String(init.body) : '';
                pr.then(function (r) {
                  try { r.clone().text().then(function (t) { self.capture(url0, t, body0); }); } catch (e) {}
                  return r;
                }, function () {});
              }
            } catch (e) {}
            return pr;
          };
          nf.__lxq = true;
          PAGE.fetch = nf;
        }
      } catch (e) {}
      try {
        var XHRP = (PAGE.XMLHttpRequest || XMLHttpRequest).prototype;
        if (!XHRP.send.__lxq) {
          var os = XHRP.send;
          var ns = function () {
            var xhr = this;
            try { xhr.__lxqBody = arguments[0] ? String(arguments[0]) : ''; } catch (e) {}
            try {
              xhr.addEventListener('load', function () {
                try {
                  if (xhr.__lxqUrl && self.CAP_RE.test(xhr.__lxqUrl)) {
                    self.capture(xhr.__lxqUrl, xhr.responseText || '', xhr.__lxqBody || '');
                  }
                } catch (e) {}
              });
            } catch (e) {}
            return os.apply(xhr, arguments);
          };
          ns.__lxq = true;
          XHRP.send = ns;
        }
        var ox = (PAGE.XMLHttpRequest || XMLHttpRequest).prototype.open;
        if (!ox.__lxq) {
          var nx = function (method, url) {
            try {
              this.__lxqUrl = String(url || '');
              this.__lxqMethod = String(method || '');
              if (url && self.CAP_RE.test(String(url))) {
                var base = String(url).split('?')[0];
                if (self.urls.indexOf(base) === -1) self.urls.push(base);
              }
              if (url && self.PAT.test(String(url))) self.record('xhr', String(url), method);
            } catch (e) {}
            return ox.apply(this, arguments);
          };
          nx.__lxq = true;
          (PAGE.XMLHttpRequest || XMLHttpRequest).prototype.open = nx;
        }
      } catch (e) {}
    },
    record: function (kind, url, body) {
      var k = kind + ' ' + String(url).slice(0, 120);
      if (this.seen[k] && Date.now() - this.seen[k] < 30000) return;
      this.seen[k] = Date.now();
      this.hits.push({ t: new Date().toISOString(), kind: kind, url: String(url).slice(0, 300), body: body ? String(body).slice(0, 300) : '' });
      if (this.hits.length > 150) this.hits.shift();
      Logger.dbg('接口：' + String(url).slice(0, 90));
    },
    dump: function () {
      return {
        version: VERSION,
        queueSnapshot: (function () { try { return Queue.snapshot(); } catch (e) { return null; } })(),
        courseReport: (function () { try { return Queue.report(); } catch (e) { return null; } })(),
        lastFailCardHtml: Queue.lastFailHtml || null,
        blackbox: (function () { try { return Blackbox.snapshot(); } catch (e) { return null; } })(),
        pickedCard: Queue.lastPick || null,
        url: location.href,
        host: location.hostname,
        config: Config.all(),
        status: Status.line,
        done: Done.all().length,
        video: (function () {
          var v = Video.find();
          return v ? { src: String(v.currentSrc || v.src).slice(0, 200), t: v.currentTime, d: v.duration, paused: v.paused, rate: v.playbackRate } : null;
        })(),
        interfaces: this.hits,
        apiCaptures: this.captures || [],
        logs: LOGS.slice(-120)
      };
    }
  };

  /* ------------------------------------------------------------------ *
   * 导航拦截：课程若用 window.open 开新标签，改成当前页跳转
   * （模拟点击常被弹窗拦截，新标签也就不会出现，表现为“点了没反应”）
   * ------------------------------------------------------------------ */
  var Nav = {
    init: function () {
      try {
        if (PAGE.open && !PAGE.open.__lxq) {
          PAGE.open = function (u) {
            try { Logger.ok('页面要求开新窗口：' + String(u).slice(0, 70) + ' → 已改为本页跳转'); } catch (e) {}
            if (u) { setTimeout(function () { try { location.href = u; } catch (e) {} }, 50); }
            return null;
          };
          PAGE.open.__lxq = true;
        }
      } catch (e) {}
      try {
        var h = PAGE.history;
        if (h && h.pushState && !h.pushState.__lxq) {
          var op = h.pushState;
          h.pushState = function () {
            var r = op.apply(this, arguments);
            try { Logger.info('路由跳转 → ' + location.pathname + location.search); } catch (e) {}
            return r;
          };
          h.pushState.__lxq = true;
        }
      } catch (e) {}
    }
  };

  // 立刻挂钩网络请求：document-start 注入时，应用的初始请求还没发出去
  try { Net.init(); } catch (e) {}

  /* ------------------------------------------------------------------ *
   * 控制面板
   * ------------------------------------------------------------------ */
  var PANEL_CSS = '\
.panel{all:initial;display:block;position:relative;width:276px;background:#141a24;color:#dfe7f3;border:1px solid #273245;border-radius:10px;box-shadow:0 10px 30px rgba(0,0,0,.45);font:12px/1.55 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;overflow:hidden}\
.panel *{box-sizing:border-box;font-family:inherit}\
.hd{display:flex;align-items:center;gap:6px;padding:8px 10px;background:linear-gradient(90deg,#1b2739,#16202e);cursor:move;user-select:none;border-bottom:1px solid #273245}\
.hd b{color:#5aa8ff;font-size:12px;font-weight:600}\
.hd i{color:#6b7d96;font-style:normal;font-size:10px}\
.hd .sp{flex:1}\
.hd button{all:unset;cursor:pointer;color:#8fa4bf;padding:0 4px;font-size:13px}\
.hd button:hover{color:#5aa8ff}\
.bd{padding:8px 10px 10px;display:block;max-height:70vh;overflow:auto}\
.bd.hide{display:none}\
.rw{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:3px 0}\
.rw label{display:flex;align-items:center;gap:6px;cursor:pointer;color:#c6d3e4}\
input[type=checkbox]{all:unset;width:30px;height:16px;border-radius:9px;background:#2b374a;position:relative;transition:.15s;cursor:pointer;flex:none}\
input[type=checkbox]::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#8294ab;transition:.15s}\
input[type=checkbox]:checked{background:#1f5fa8}\
input[type=checkbox]:checked::after{left:16px;background:#7cc0ff}\
input[type=range]{all:unset;-webkit-appearance:none;width:104px;height:4px;background:#2b374a;border-radius:2px;cursor:pointer}\
input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:12px;height:12px;border-radius:50%;background:#5aa8ff;cursor:pointer}\
input[type=number]{all:unset;width:56px;background:#1d2735;border:1px solid #2b374a;border-radius:5px;color:#dfe7f3;padding:2px 5px;font-size:11px;text-align:center}\
.hd .chip{font-size:10px;padding:1px 7px;border-radius:9px;background:#2b374a;color:#8fa4bf;margin-left:5px;font-weight:600}\
.hd .chip.on{background:#1c5537;color:#7fe0a5}\
.btns button.ghost{background:transparent;border-color:#22304a;color:#7f93ad;font-size:10px;flex:0 0 auto;padding:4px 8px}\
.pbtn{all:unset;cursor:pointer;padding:0 4px;border-radius:4px;background:#1d2735;color:#9fb6d0;font-size:10px;border:1px solid #2b3c58;line-height:15px}\
.pbtn:hover{background:#2c3f60;color:#fff}\
.pbtn.on{background:#1f5fa8;color:#fff;border-color:#2f7ad0}\
.ps{display:flex;gap:4px}\
.qstat{color:#8fd0a0;border-color:#26383a}\
.cred{margin:6px 0 8px;border:1px solid #2a3b47;border-radius:8px;background:#131c22;overflow:hidden}\
.cred-hd{display:flex;align-items:center;gap:6px;padding:6px 8px;cursor:pointer;user-select:none}\
.cred-hd b{color:#9fd6ff;font-weight:600}\
.cred-hd span{color:#9fb6c6;font-size:12px;flex:1;white-space:normal;line-height:1.35;overflow:visible;text-overflow:clip}\
.cred-hd i{color:#6f8b9c;font-style:normal}\
.cred-bd{padding:2px 8px 8px}\
.cred-row{display:flex;align-items:center;gap:6px;font-size:12px;color:#c9d8e3;margin-top:4px}\
.cred-row span{width:56px;color:#9fb6c6}\
.cred-row b{flex:1;font-weight:600;color:#e6f1f8}\
.cred-row em{font-style:normal;color:#8fd0a0}\
.bar{height:6px;border-radius:3px;background:#22313c;overflow:hidden;margin-top:3px}\
.bar i{display:block;height:100%;background:#4a90d9;transition:width .4s}\
.bar i.ok{background:#4ad98b}\
.bar i.mid{background:#d9b64a}\
.cred-at{margin-top:6px;font-size:11px;color:#6f8b9c}\
.cred-at.stale{color:#d9b64a}\
.cred-party{margin-top:5px;padding-top:5px;border-top:1px dashed #22313c}\
.firstrun{margin-top:7px;padding:6px 8px;border-radius:6px;background:#2a2416;border:1px solid #4a3d1f;color:#f0c869;font-size:11px;line-height:1.55}\
.firstrun b{color:#ffd98a}\
.stat{margin:7px 0 0;padding:6px 8px;background:#101722;border:1px solid #223045;border-radius:6px;color:#9fd0ff;font-size:11px;word-break:break-all}\
.btns{display:flex;flex-wrap:wrap;gap:5px;margin-top:7px}\
.btns button{all:unset;cursor:pointer;flex:1 1 auto;text-align:center;padding:4px 6px;border-radius:5px;background:#22304a;color:#cfe0f5;font-size:11px;border:1px solid #2b3c58}\
.btns button:hover{background:#2c3f60;color:#fff}\
.btns button.pri{background:#1f5fa8;border-color:#2f7ad0;color:#fff}\
.btns button.party{background:#4d2f27;border-color:#714838;color:#ffd8bd}\
.btns button.party.on{background:#8b4a2c;border-color:#c27a48;color:#fff}\
.log{margin-top:7px;height:104px;overflow:auto;background:#0d131c;border:1px solid #1f2a3a;border-radius:6px;padding:4px 6px;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace}\
.log div{white-space:pre-wrap;word-break:break-all;color:#93a7c0}\
.log .ok{color:#6fd38b}.log .warn{color:#f0b955}.log .err{color:#ff7b7b}.log .dbg{color:#61748c}\
.tip{margin-top:6px;color:#61748c;font-size:10px;line-height:1.4}\
.frame{margin-top:6px;padding:4px 6px;background:#101722;border:1px dashed #24334a;border-radius:5px;color:#7f93ad;font-size:10px;word-break:break-all}\
';

  var Panel = {
    mounted: false,
    host: null,
    root: null,
    el: {},
    frames: {},

    closedHosts: function () {
      try { return JSON.parse(localStorage.getItem(CLOSED_KEY) || '[]') || []; } catch (e) { return []; }
    },
    // 永久不显示：只由 ?lxq=0 显式触发
    isClosedPermanent: function () { return this.closedHosts().indexOf(location.hostname) !== -1; },
    // 临时隐藏：点 × 只影响当前标签页会话（关闭标签页即恢复）
    hiddenSession: function () {
      try {
        var h = JSON.parse(sessionStorage.getItem('lxq_panel_hidden_v1') || 'null');
        return !!(h && h.host === location.hostname && Date.now() < (h.until || 0));
      } catch (e) { return false; }
    },
    hideSession: function () {
      try {
        sessionStorage.setItem('lxq_panel_hidden_v1', JSON.stringify({
          host: location.hostname, until: Date.now() + 8 * 3600000
        }));
      } catch (e) {}
      try { Blackbox.add('panelClose', { host: location.hostname, mode: 'session' }, true); } catch (e) {}
      Logger.info('面板已隐藏（仅本次会话有效；刷新或新标签页会恢复）');
      this.unmount();
    },
    isClosed: function () { return this.isClosedPermanent() || this.hiddenSession(); },
    closeHere: function () { this.hideSession(); },
    closeHerePermanent: function () {
      var a = this.closedHosts();
      if (a.indexOf(location.hostname) === -1) a.push(location.hostname);
      try { localStorage.setItem(CLOSED_KEY, JSON.stringify(a)); } catch (e) {}
      try { Blackbox.add('panelClose', { host: location.hostname, mode: 'permanent' }, true); } catch (e) {}
      this.unmount();
    },
    reopen: function () {
      var a = this.closedHosts().filter(function (h) { return h !== location.hostname; });
      try { localStorage.setItem(CLOSED_KEY, JSON.stringify(a)); } catch (e) {}
      this.mount();
    },

    launcherMounted: false,
    launcher: null,

    // 任何站点都挂一个 40px 小圆球：点开就是完整面板，彻底避免“看不到界面”
    mountLauncher: function () {
      if (!IS_TOP || !document.documentElement) return;
      if (this.isClosed()) return;
      if (this.launcherMounted && this.launcher && this.launcher.isConnected) return;
      this.launcherMounted = true;
      var host = document.createElement('div');
      host.id = 'lxq-launcher';
      host.style.cssText = 'position:fixed;right:14px;bottom:110px;z-index:2147483646;';
      ['position:fixed', 'right:14px', 'bottom:110px', 'z-index:2147483646',
       'display:block', 'visibility:visible', 'opacity:1', 'pointer-events:auto'].forEach(function (kv) {
        var i = kv.indexOf(':');
        try { host.style.setProperty(kv.slice(0, i), kv.slice(i + 1), 'important'); } catch (e) {}
      });
      var sh = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      sh.innerHTML =
        '<style>' +
        '.b{all:unset;display:flex;align-items:center;justify-content:center;width:42px;height:42px;border-radius:50%;' +
        'background:linear-gradient(135deg,#1f5fa8,#2f7ad0);color:#fff;font:600 13px/1 -apple-system,"PingFang SC",sans-serif;' +
        'box-shadow:0 6px 18px rgba(0,0,0,.45);cursor:pointer;user-select:none;transition:.15s}' +
        '.b:hover{filter:brightness(1.15);transform:scale(1.04)}' +
        '</style><div class="b" title="连心桥助手（点击展开）">连</div>';
      document.documentElement.appendChild(host);
      var self = this;
      sh.querySelector('.b').addEventListener('click', function () {
        if (self.mounted) self.unmount();
        else self.mount();
      });
      this.launcher = host;
    },

    hideLauncher: function () { if (this.launcher) this.launcher.style.display = 'none'; },
    showLauncher: function () {
      if (!this.launcher) { this.launcherMounted = false; this.mountLauncher(); return; }
      this.launcher.style.display = '';
    },

    shouldMount: function () {
      if (!IS_TOP) return false;
      if (/[?&]lxq=1/.test(location.search)) return true;   // 网址加 ?lxq=1 强制展开面板
      if (this.isClosed()) return false;
      if (hostAllowed()) return true;
      if (document.querySelector('video')) return true;
      if (/course|lesson|study|learn|video|train|class/i.test(location.href)) return true;
      return false;
    },

    isAlive: function () {
      return !!(this.host && this.host.isConnected);
    },

    // 兜底：面板反复丢失超过 20 秒，整页刷新让脚本重新注入
    watchdog: function () {
      if (!Config.get('enabled')) return;
      this.missingSince = 0;
      var now = Date.now();
      try {
        var rec = JSON.parse(sessionStorage.getItem('lxq_panel_reload_v1') || '{"n":0,"t":0}');
        if (now - rec.t > 3600000) rec = { n: 0, t: now };
        if (rec.n >= 3) {
          Logger.warn('面板已丢失且刷新次数达上限（3 次/小时），停止自动刷新，请手动 Ctrl+F5');
          return;
        }
        rec.n++;
        sessionStorage.setItem('lxq_panel_reload_v1', JSON.stringify(rec));
      } catch (e) {}
      this.watchdogFires = (this.watchdogFires || 0) + 1;
      try { Blackbox.save('panel-lost'); } catch (e) {}   // 先把现场存成文件再刷新
      Logger.warn('面板持续丢失超过 15 秒 → 刷新页面恢复（第 ' + this.watchdogFires + ' 次）');
      Logger.info('平台有断点续播，刷新后本节会从上一次的位置继续，不会重看');
      try { sessionStorage.setItem('lxq_self_reload_v1', '1'); } catch (e) {}
      SafeReload.do('看门狗：面板丢失');
    },

    watch: function () {
      if (!IS_TOP || this._obs) return;
      try {
        var self = this;
        var heal = function () { try { self.heal(); } catch (e) {} };
        this._obs = new MutationObserver(heal);
        if (document.documentElement) this._obs.observe(document.documentElement, { childList: true });
        if (document.body) this._obs.observe(document.body, { childList: true });
        // SPA 路由切换、页面回到前台、标签页恢复等时机再兜一层
        ['popstate', 'hashchange', 'pageshow', 'focus', 'visibilitychange'].forEach(function (ev) {
          try { window.addEventListener(ev, heal); } catch (e) {}
        });
        try { window.addEventListener('resize', heal); } catch (e) {}
      } catch (e) {}
    },

    // 页面重新渲染会把宿主节点删掉，这里做自愈：节点没了就重建
    heal: function () {
      // 会话隐藏到期后自动失效，便于恢复
      try {
        var hh = JSON.parse(sessionStorage.getItem('lxq_panel_hidden_v1') || 'null');
        if (hh && Date.now() >= (hh.until || 0)) sessionStorage.removeItem('lxq_panel_hidden_v1');
      } catch (e) {}
      if (!IS_TOP || !Config.get('showPanel') || this.isClosed()) return;
      try {
        // 关键：从未挂载成功（mounted=false）时也要补挂，否则一次失败就永久没面板
        if (!this.mounted) {
          if (!this.shouldMount()) return;   // 不该显示的站点保持不显示（圆球仍在）
          this.mountAttempts = (this.mountAttempts || 0) + 1;
          this.mount();
          if (this.mounted && this.isAlive()) {
            Blackbox.add('panelUp', { after: this.mountAttempts }, true);
            Logger.ok('面板已补挂载（第 ' + this.mountAttempts + ' 次尝试）');
          } else if (this.mountAttempts % 10 === 1) {
            Logger.warn('面板仍未挂载成功（第 ' + this.mountAttempts + ' 次尝试）');
            Blackbox.add('panelFail', { attempts: this.mountAttempts }, true);
          }
          return;
        }
        // 节点还在，但可能被站点 CSS 压成不可见：强制恢复
        if (this.isAlive()) {
          var st = this.host.style;
          if (st.getPropertyValue('display') !== 'block') st.setProperty('display', 'block', 'important');
          if (st.getPropertyValue('visibility') !== 'visible') st.setProperty('visibility', 'visible', 'important');
          if (st.getPropertyValue('opacity') !== '1') st.setProperty('opacity', '1', 'important');
          this.missingSince = 0;
        }

        if (this.mounted && !this.isAlive()) {
          this.remounts = (this.remounts || 0) + 1;
          Logger.warn('面板节点被页面移除，重新挂载（第 ' + this.remounts + ' 次）');
          this.mounted = false;
          this.host = null;
          this.mount();

          // 连续重建失败/反复被移除 → 记时，超时就整页刷新把脚本重新注入
          if (!this.missingSince) this.missingSince = Date.now();
          if (Date.now() - this.missingSince > 15000) {
            this.watchdog();
          }
        }
        if (this.launcherMounted && this.launcher && !this.launcher.isConnected) {
          this.launcherMounted = false;
          this.launcher = null;
          this.mountLauncher();
        }
      } catch (e) {}
    },

    mount: function () {
      if (!document.documentElement) return;
      if (this.mounted && this.isAlive()) return;
      this.mounted = false;
      this.host = null;
      try {
        this._mount();
      } catch (e) {
        try { Blackbox.add('panelFail', { msg: String(e && e.message).slice(0, 120) }, true); } catch (e2) {}
        Logger.warn('面板挂载失败：' + (e && e.message) + '（稍后自动重试）');
        try { if (this.host && this.host.parentNode) this.host.parentNode.removeChild(this.host); } catch (e2) {}
        this.mounted = false;
        this.host = null;
      }
    },

    _mount: function () {
      this.mounted = true;
      var host = document.createElement('div');
      host.id = 'lxq-panel-host';
      host.style.cssText = 'position:fixed;top:96px;right:16px;z-index:2147483647;';
      ['position:fixed', 'top:96px', 'right:16px', 'z-index:2147483647',
       'display:block', 'visibility:visible', 'opacity:1', 'pointer-events:auto'].forEach(function (kv) {
        var i = kv.indexOf(':');
        try { host.style.setProperty(kv.slice(0, i), kv.slice(i + 1), 'important'); } catch (e) {}
      });
      var sh = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
      var cfg = Config.all();

      var html = '<style>' + PANEL_CSS + '</style><div class="panel">' +
        '<div class="hd" id="hd"><b>连心桥助手</b><i>v' + VERSION + '</i>' +
        '<span class="chip" id="chip">已暂停</span><span class="sp"></span>' +
        '<button id="btnFold" title="折叠">–</button><button id="btnClose" title="本站不再显示">×</button></div>' +
        '<div class="bd" id="bd">' +
        '<div class="rw"><label><input type="checkbox" data-k="enabled"> 启用自动学习</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="autoplay"> 自动播放</label>' +
        '<label><input type="checkbox" data-k="mute"> 静音</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="autoNext"> 自动下一节</label>' +
        '<label><input type="checkbox" data-k="killDialog"> 自动确认弹窗</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="keepVisible"> 后台伪装</label>' +
        '<label><input type="checkbox" data-k="idleJitter"> 活动保活</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="quizGuard"> 弹题拦截</label>' +
        '<label><input type="checkbox" data-k="autoPickSingle"> 自动选首项</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="autoOpt"> 必修完成后自动转选修</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="autoSelf"> 必修选修完成后自动学精品课程</label></div>' +
        '<div class="rw"><label><input type="checkbox" data-k="lockRate"> 锁倍速</label>' +
        '<input type="range" min="1" max="3" step="0.1" data-k="rate"><b id="rateV" style="color:#5aa8ff">1.0x</b></div>' +
        '<div class="rw"><span>快捷</span><span class="ps">' +
        '<button class="pbtn" data-rate="1.5">1.5</button><button class="pbtn" data-rate="2">2.0</button>' +
        '<button class="pbtn" data-rate="2.5">2.5</button><button class="pbtn" data-rate="3">3.0</button>' +
        '</span></div>' +
        '<div class="rw"><span>时间上限(分,0不限)</span><input type="number" min="0" step="10" data-k="maxMinutes"></div>' +
        '<div class="stat" id="stat">待机</div>' +
        '<div class="stat qstat" id="qstat">必修课：未扫描 · 点「开始学习」后自动识别</div>' +
        '<div class="cred" id="cred">' +
        '<div class="cred-hd" id="credHd"><b>学时</b><span id="credBrief">集中培训 — · 网络自学 —</span><i id="credArrow">▸</i></div>' +
        '<div class="cred-bd" id="credBd" style="display:none">' +
        '<div class="cred-row"><span>集中培训</span><b id="credJiNum">—</b><em id="credJiRate">—</em></div>' +
        '<div class="bar"><i id="credJiBar" style="width:0%"></i></div>' +
        '<div class="cred-row"><span>网络自学</span><b id="credZiNum">—</b><em id="credZiRate">—</em></div>' +
        '<div class="bar"><i id="credZiBar" style="width:0%"></i></div>' +
        '<div class="cred-party" id="credParty" style="display:none">' +
        '<div class="cred-row"><span>党员专题</span><b id="credPartyNum">—</b><em id="credPartyRate">—</em></div>' +
        '<div class="bar"><i id="credPartyBar" style="width:0%"></i></div>' +
        '<div class="cred-at" id="credPartyAt"></div>' +
        '<div class="cred-at" id="credPartyCur"></div>' +
        '</div>' +
        '<div class="cred-at" id="credAt"></div>' +
        '</div></div>' +
        '<div class="firstrun" id="firstrun">用法：停在「必修课」清单页 → 点「开始学习」，之后全自动（自动扫清单、自动开课、自动切章节）</div>' +
        '<div class="btns"><button id="btnHost" class="pri" title="锁定当前页为学习区并开始自动学习">开始学习</button>' +
        '<button id="btnStop">暂停</button>' +
        '<button id="btnStage">切换→选修</button>' +
        '<button id="btnSelf">学习自学课程</button>' +
        '<button id="btnParty" class="party" title="党员专题学习（默认关闭）：自动去专题培训列表找「全区党员专题线上培训」并开始学习">党员专题学习</button>' +
        '<button id="btnResetQ">重置队列</button>' +
        '<button id="btnRefresh">刷新并解锁</button>' +
        '<button id="btnDump" class="ghost">导出诊断</button></div>' +
        '<div class="frame" id="frames" style="display:none"></div>' +
        '<div class="log" id="log"></div>' +
        '<div class="tip">面板只在顶层窗口渲染；视频在 iframe 里时，状态会由子框架回传显示。</div>' +
        '</div></div>';

      sh.innerHTML = html;
      this.host = host;                       // 先记录，避免中途抛错后失去引用
      document.documentElement.appendChild(host);
      this.hideLauncher();

      var self = this;
      var q = function (s) { return sh.querySelector(s); };
      this.host = host;
      this.root = sh;
      this.el = {
        bd: q('#bd'), stat: q('#stat'), log: q('#log'), rateV: q('#rateV'), qstat: q('#qstat'), firstrun: q('#firstrun'), chip: q('#chip'),
        frames: q('#frames'), hd: q('#hd')
      };

      // 初始化控件
      each(sh.querySelectorAll('[data-k]'), function (inp) {
        var k = inp.getAttribute('data-k');
        if (inp.type === 'checkbox') inp.checked = !!cfg[k];
        else inp.value = cfg[k];
      });
      this.el.rateV.textContent = Number(cfg.rate).toFixed(1) + 'x';

      // 绑定控件
      each(sh.querySelectorAll('[data-k]'), function (inp) {
        var k = inp.getAttribute('data-k');
        var ev = (inp.type === 'checkbox') ? 'change' : 'input';
        inp.addEventListener(ev, function () {
          var val = (inp.type === 'checkbox') ? inp.checked : (inp.type === 'range' || inp.type === 'number' ? Number(inp.value) : inp.value);
          var patch = {}; patch[k] = val;
          Config.patch(patch);
          if (k === 'rate') {
            self.el.rateV.textContent = Number(val).toFixed(1) + 'x';
          }
          if (k === 'enabled') { val ? Engine.ensure() : null; Engine.kick(); }
        });
      });

      // 快捷倍速档位
      var markPresets = function (r) {
        each(sh.querySelectorAll('.pbtn'), function (b) {
          b.classList.toggle('on', Math.abs(Number(b.getAttribute('data-rate')) - Number(r)) < 0.01);
        });
      };
      each(sh.querySelectorAll('.pbtn'), function (b) {
        b.addEventListener('click', function () {
          var r = Number(b.getAttribute('data-rate'));
          Config.patch({ rate: r });
          self.el.rateV.textContent = Number(r).toFixed(1) + 'x';
          markPresets(r);
          var v = Video.find();
          if (v) RateLock.apply(v, r);
          Logger.ok('倍速切到 ' + r + 'x');
        });
      });
      markPresets(cfg.rate);
      this.el.markPresets = markPresets;

      // 主按钮：加入本站白名单 + 锁定当前页为学习区 + 开启自动化
      q('#btnHost').addEventListener('click', function () {
        var h = location.hostname;
        if (h) {
          var list = (Config.get('hosts') || []).slice();
          if (list.indexOf(h) === -1) list.push(h);
          Config.patch({ hosts: list });
        }
        Queue.clearAllDone();            // 解除「全部完成」锁：平台新增课程后能重新开始
        Queue.setArea();                 // 锁定学习区，之前不会乱点
        Config.patch({ enabled: true });
        self.sync();
        Logger.ok('已开始学习，学习区锁定为：' + location.pathname);
        // 顺手扫一遍清单，给出门数与顺序，然后由队列接手
        try { if (self.scan) self.scan(); } catch (e) {}
        Engine.kick();
      });

      q('#btnStop').addEventListener('click', function () {
        Config.patch({ enabled: false });
        self.sync();
        Logger.warn('已暂停');
      });
      // 扫清单（主按钮点击后也会自动调用）
      this.scan = function () {
        var rep = Queue.report();
        if (!rep.rows.length) {
          Logger.warn('没识别到课程卡片：请确认当前停在「必修课」清单页（不是播放页/专题培训页）');
          Bus.emit('queue', '未识别到课程 · 确认在必修课清单页');
          return;
        }
        Queue.build(true);
        var st = rep.stat;
        Logger.ok('清单分类：共 ' + st.total + ' 条 → 必修 ' + st.req + '，选修 ' + st.opt +
          (st.unknown ? '，未标注 ' + st.unknown : ''));
        Logger.ok('学习状态：已完成 ' + st.done + '，学习中 ' + st.doing + '，未开始 ' + st.todo);
        rep.rows.forEach(function (r) {
          var lvl = r.done ? 'ok' : (r.percent > 0 ? 'info' : 'warn');
          Logger.push(lvl, (r.no < 10 ? ' ' : '') + r.no + '. [' + r.kind + '] ' + r.status +
            (r.percent != null ? ' ' + r.percent + '%' : '') + '  ' + r.title);
        });
        // 复制成文本，方便贴出来核对
        var text = Queue.reportText();
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              Logger.ok('分类清单已复制到剪贴板');
            }, function () {});
          }
        } catch (e) {}
        try { console.table(rep.rows); } catch (e) {}
        return rep;
      };
      q('#btnSelf').addEventListener('click', function () {
        // 一键跳到精品课程并开始学习
        Queue.selfTried = true;
        Queue.allDone = false;
        Queue.enterStage('self');            // 内部会跳转到 /course
        Config.patch({ enabled: true });
        setTimeout(function () { try { Queue.resumeOnList(1); } catch (e) {} }, 2000);
      });

      q('#btnParty').addEventListener('click', function () {
        try { Party.click(); } catch (e) { Logger.warn('党员专题学习启动失败：' + e.message); }
      });

      q('#btnStage').addEventListener('click', function () {
        // 必修 → 选修 → 精品课程 → 必修 循环，每次都真正跳到对应清单页
        var next = (Queue.stage === 'req') ? 'opt' : (Queue.stage === 'opt' ? 'self' : 'req');
        Queue.enterStage(next);
        Queue.allDone = false;
        try { var st = Queue.load(); if (st) { st.allDone = false; Queue.save(); } } catch (e) {}
        Config.patch({ enabled: true });
        setTimeout(function () { try { Queue.resumeOnList(1); } catch (e) {} }, 1200);
      });

      q('#btnRefresh').addEventListener('click', function () {
        Logger.ok('手动刷新并解锁');
        try { SingleTab.release(true); } catch (e) {}
        SafeReload.do('手动刷新并解锁');
      });

      q('#btnResetQ').addEventListener('click', function () {
        Queue.reset();
        Logger.ok('必修课队列已重置');
      });
      q('#btnDump').addEventListener('click', function () { self.download(); });

      Bus.on('status', function () {
        if (!Queue.inArea() && Config.get('enabled') && self.el.qstat) {
          self.el.qstat.textContent = '不在学习区：请在正确的清单页点「开始」';
        }
      });

      Bus.on('queue', function (s) {
        if (self.el.qstat) self.el.qstat.textContent = Party.decorateStat(s);
        if (self.el.firstrun) self.el.firstrun.style.display = 'none';
      });

      // 课程页不会重新扫描清单，挂载时从存储恢复队列进度，避免一直显示“未扫描”
      try {
        // 有接口数据时以接口为准，顺手修复历史遗留的不完整队列
        var apiN = 0;
        try { apiN = ApiList.stats().total; } catch (e) {}
        var stPre = Queue.load();
        if (apiN && stPre && (!stPre.items || stPre.items.length < 2 || !stPre.fromApi)) {
          try { Queue.buildFromApi(); } catch (e) {}
        }
        var st0 = Queue.load();
        if (st0 && st0.items && st0.items.length) {
          var done0 = 0;
          st0.items.forEach(function (i) { if (i.completed) done0++; });
          var nx0 = Queue.next();
          var hs0 = Hours.text();
          if (self.el.qstat) {
            self.el.qstat.textContent = Party.decorateStat(stageLabel(Queue.stage) +
              done0 + '/' + st0.items.length + ' 完成' +
              (nx0 ? ' · 下一门：' + nx0.title.slice(0, 14) : ' · 本阶段完成') +
              (hs0 ? ' · ' + hs0 : ''));
          }
          if (self.el.firstrun) self.el.firstrun.style.display = 'none';
        }
      } catch (e) {}

      // 已经配置好（站点在白名单 + 扫过清单）就不再啰嗦
      if (this.el.firstrun && hostAllowed() && Queue.load()) {
        this.el.firstrun.style.display = 'none';
      }
      q('#btnClose').addEventListener('click', function () { self.closeHere(); });
      q('#btnFold').addEventListener('click', function () {
        self.el.bd.classList.toggle('hide');
      });

      // 拖动
      var drag = null;
      this.el.hd.addEventListener('mousedown', function (e) {
        drag = { x: e.clientX, y: e.clientY, top: host.offsetTop, left: host.offsetLeft };
        e.preventDefault();
      });
      window.addEventListener('mousemove', function (e) {
        if (!drag) return;
        host.style.top = Math.max(0, drag.top + (e.clientY - drag.y)) + 'px';
        host.style.left = Math.max(0, drag.left + (e.clientX - drag.x)) + 'px';
        host.style.right = 'auto';
      });
      window.addEventListener('mouseup', function () { drag = null; });

      // ---- 学时看板 ----
      var credOpen = false;
      try { credOpen = localStorage.getItem('lxq_credit_open_v1') === '1'; } catch (e) {}
      var credBd = q('#credBd'), credArrow = q('#credArrow');
      var applyOpen = function (open) {
        credOpen = open;
        if (credBd) credBd.style.display = open ? 'block' : 'none';
        if (credArrow) credArrow.textContent = open ? '▾' : '▸';
        try { localStorage.setItem('lxq_credit_open_v1', open ? '1' : '0'); } catch (e) {}
      };
      applyOpen(credOpen);
      q('#credHd').addEventListener('click', function () { applyOpen(!credOpen); });

      var fmt1 = function (n) { return (Math.round(Number(n) * 10) / 10).toFixed(1); };
      var setBar = function (el, pct) {
        if (!el) return;
        el.style.width = Math.max(0, Math.min(100, pct)) + '%';
        el.className = pct >= 99.5 ? 'ok' : (pct >= 70 ? '' : 'mid');
      };

      // 党员专题：只有成功读到过学时数据（Party.statsSave）才显示这一节；否则整块隐藏
      var renderParty = function (s) {
        s = s || Party.statsLoad();
        var box = q('#credParty');
        if (!box) return;
        if (!s) { box.style.display = 'none'; return; }
        box.style.display = 'block';
        var p = Number(s.progress) || 0;
        if (q('#credPartyNum')) q('#credPartyNum').textContent = fmt1(s.reqCreditDone) + ' / ' + fmt1(s.reqCredit) + ' 学时';
        if (q('#credPartyRate')) q('#credPartyRate').textContent = p.toFixed(2) + '%';
        setBar(q('#credPartyBar'), p);
        if (q('#credPartyAt')) {
          var pt = new Date(s.at || Date.now());
          var pmins = Math.round((Date.now() - (s.at || 0)) / 60000);
          q('#credPartyAt').textContent = '已完成 ' + s.reqDone + ' / ' + s.reqTotal + ' 门 · 更新于 ' +
            ('0' + pt.getHours()).slice(-2) + ':' + ('0' + pt.getMinutes()).slice(-2) +
            (pmins >= 10 ? '（' + pmins + ' 分钟前）' : '');
          q('#credPartyAt').className = 'cred-at' + (pmins >= 10 ? ' stale' : '');
        }
        if (q('#credPartyCur')) {
          var cur = q('#credPartyCur');
          if (s.reqDone >= s.reqTotal) { cur.textContent = '必修已全部完成'; cur.title = ''; }
          else if (s.currentTitle) {
            cur.textContent = '当前：' + String(s.currentTitle).slice(0, 30) +
              '（' + (Math.round(Number(s.currentPct) * 100) / 100) + '%）';
            cur.title = s.currentTitle;
          } else { cur.textContent = ''; cur.title = ''; }
        }
      };

      var renderCredit = function (d) {
        d = d || Credit.load();
        var ps = null;
        try { ps = Party.statsLoad(); } catch (e) {}
        var partyTail = ps ? ' · 党员专题 ' + (Number(ps.progress) || 0).toFixed(1) + '%' : '';
        if (!d) {
          if (q('#credBrief')) q('#credBrief').textContent = '集中培训 — · 网络自学 —' + partyTail;
          renderParty(ps);
          return;
        }
        var ji = d.ji || {}, zi = d.zi || {};
        var jr = isFinite(ji.rate) ? ji.rate : (ji.total ? ji.done / ji.total * 100 : 0);
        var zr = isFinite(zi.rate) ? zi.rate : (zi.total ? zi.done / zi.total * 100 : 0);
        if (q('#credBrief')) q('#credBrief').textContent =
          '集中培训 ' + jr.toFixed(1) + '% · 网络自学 ' + zr.toFixed(1) + '%' + partyTail;
        if (q('#credJiNum')) q('#credJiNum').textContent = fmt1(ji.done) + ' / ' + fmt1(ji.total) + ' 学时';
        if (q('#credZiNum')) q('#credZiNum').textContent = fmt1(zi.done) + ' / ' + fmt1(zi.total) + ' 学时';
        if (q('#credJiRate')) q('#credJiRate').textContent = jr.toFixed(2) + '%';
        if (q('#credZiRate')) q('#credZiRate').textContent = zr.toFixed(2) + '%';
        setBar(q('#credJiBar'), jr);
        setBar(q('#credZiBar'), zr);
        if (q('#credAt')) {
          var mins = Math.round((Date.now() - (d.at || 0)) / 60000);
          var t = new Date(d.at || Date.now());
          q('#credAt').textContent = '更新于 ' +
            ('0' + t.getHours()).slice(-2) + ':' + ('0' + t.getMinutes()).slice(-2) +
            (mins >= 10 ? '（' + mins + ' 分钟前，取数可能失败）' : '');
          q('#credAt').className = 'cred-at' + (mins >= 10 ? ' stale' : '');
        }
        renderParty(ps);
      };
      Bus.on('credit', renderCredit);
      Bus.on('party-stats', function (s) {
        renderCredit(Credit.load());
        try {
          if (Party.isCurrentClass() && self.el.qstat) self.el.qstat.textContent = Party.decorateStat('');
        } catch (e) {}
      });
      renderCredit(Credit.load());

      Bus.on('log', function (e) { self.renderLog(); });
      Bus.on('status', function (s) { self.renderStat(s); });
      Bus.on('config', function () { self.sync(); });
      Bus.on('frame-status', function (d) { self.renderFrame(d); });

      this.renderLog();
      this.renderStat(Status.line);
      this.sync();          // 初始化状态胶囊与暂停按钮可用性
    },

    unmount: function () {
      if (this.host && this.host.parentNode) this.host.parentNode.removeChild(this.host);
      this.mounted = false;
      this.host = null;
      this.showLauncher();
    },

    sync: function () {
      if (!this.mounted) return;
      var cfg = Config.all();
      // 状态胶囊 + 暂停按钮可用性
      try {
        var run = !!cfg.enabled;
        var chip = this.el.chip;
        if (chip) {
          chip.textContent = run ? '运行中' : '已暂停';
          chip.className = 'chip' + (run ? ' on' : '');
        }
        var stopBtn = this.root.querySelector('#btnStop');
        if (stopBtn) {
          stopBtn.style.opacity = run ? '1' : '.45';
          stopBtn.style.pointerEvents = run ? 'auto' : 'none';
        }
        var hostBtn = this.root.querySelector('#btnHost');
        if (hostBtn) hostBtn.textContent = '开始学习';
        var stageBtn = this.root.querySelector('#btnStage');
        if (stageBtn) stageBtn.textContent = (Queue.stage === 'req') ? '切换→选修'
          : (Queue.stage === 'opt' ? '切换→精品课程' : '切换→必修');
        var partyBtn = this.root.querySelector('#btnParty');
        if (partyBtn) {
          partyBtn.textContent = cfg.partyMode ? '党员专题学习 · 已开' : '党员专题学习';
          partyBtn.className = 'party' + (cfg.partyMode ? ' on' : '');
        }
        // 被另一个标签页占用时：置灰「开始学习」
        var occ = false;
        try { occ = SingleTab.occupied(); } catch (e) {}
        if (hostBtn) {
          hostBtn.style.opacity = occ ? '.45' : '1';
          hostBtn.style.pointerEvents = occ ? 'none' : 'auto';
        }
        if (chip && occ) { chip.textContent = '已被占用'; chip.className = 'chip'; }
      } catch (e) {}
      each(this.root.querySelectorAll('[data-k]'), function (inp) {
        var k = inp.getAttribute('data-k');
        if (inp.type === 'checkbox') inp.checked = !!cfg[k];
        else if (document.activeElement !== inp) inp.value = cfg[k];
      });
      this.el.rateV.textContent = Number(cfg.rate).toFixed(1) + 'x';
      if (this.el.markPresets) this.el.markPresets(cfg.rate);
    },

    renderStat: function (s) {
      if (!this.mounted) return;
      this.el.stat.textContent = s || '待机';
    },

    renderFrame: function (d) {
      if (!this.mounted) return;
      this.frames[d.frame] = d;
      var keys = Object.keys(this.frames).slice(-3);
      var box = this.el.frames;
      if (!keys.length) { box.style.display = 'none'; return; }
      box.style.display = 'block';
      box.innerHTML = keys.map(function (k) {
        var f = this.frames[k];
        return '<div>iframe#' + k + '：' + String(f.line).replace(/</g, '&lt;') + '</div>';
      }, this).join('');
    },

    renderLog: function () {
      if (!this.mounted) return;
      var box = this.el.log;
      var items = LOGS.slice(-60);
      var html = items.map(function (e) {
        var c = e.level === 'ok' ? 'ok' : e.level === 'warn' ? 'warn' : e.level === 'err' ? 'err' : e.level === 'dbg' ? 'dbg' : '';
        var d = new Date(e.t);
        var hh = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2);
        return '<div class="' + c + '">[' + hh + '] ' + String(e.msg).replace(/</g, '&lt;') + '</div>';
      }).join('');
      box.innerHTML = html;
      box.scrollTop = box.scrollHeight;
    },

    download: function () {
      var data = Net.dump();
      data.frameStatus = this.frames;
      var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      var d = new Date();
      var pad = function (n) { return (n < 10 ? '0' : '') + n; };
      a.download = 'lxq-diagnose-v' + VERSION + '-' +
        d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' +
        pad(d.getHours()) + pad(d.getMinutes()) + '.json';
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
      Logger.ok('诊断文件已导出');
    }
  };

  /* ------------------------------------------------------------------ *
   * 启动
   * ------------------------------------------------------------------ */
  /* ------------------------------------------------------------------ *
   * 底部横幅：任何页面都会出现，直接写出版本号
   * 目的：不依赖“找右下角小圆球”，一眼确认脚本到底有没有注入
   * ------------------------------------------------------------------ */
  var Banner = {
    el: null,
    KEY: 'lxq_auto_banner_closed_v1',

    closed: function () {
      try { return (JSON.parse(localStorage.getItem(this.KEY) || '[]') || []).indexOf(location.hostname) !== -1; } catch (e) { return false; }
    },
    dismiss: function () {
      try {
        var a = JSON.parse(localStorage.getItem(this.KEY) || '[]') || [];
        if (a.indexOf(location.hostname) === -1) a.push(location.hostname);
        localStorage.setItem(this.KEY, JSON.stringify(a));
      } catch (e) {}
      if (this.el && this.el.parentNode) this.el.parentNode.removeChild(this.el);
      this.el = null;
    },

    btn: function (text, fn, primary) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.style.cssText = 'all:unset;cursor:pointer;padding:3px 10px;border-radius:14px;font:12px/1.5 -apple-system,"PingFang SC",sans-serif;' +
        (primary ? 'background:#fff;color:#1f5fa8;font-weight:600;' : 'background:rgba(255,255,255,.18);color:#fff;') +
        'white-space:nowrap;';
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        try { fn(); } catch (e) { Logger.err('横幅操作失败：' + e.message); }
      });
      return b;
    },

    mount: function () {
      if (!IS_TOP || this.el || this.closed()) return;
      var root = document.body || document.documentElement;
      if (!root) return;

      var d = document.createElement('div');
      d.id = 'lxq-banner';
      d.style.cssText = 'position:fixed!important;left:50%!important;transform:translateX(-50%)!important;bottom:26px!important;' +
        'z-index:2147483647!important;display:flex!important;align-items:center!important;gap:10px!important;' +
        'background:linear-gradient(135deg,#1f5fa8,#2f7ad0)!important;color:#fff!important;' +
        'font:13px/1.4 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif!important;' +
        'padding:9px 14px!important;border-radius:26px!important;box-shadow:0 10px 28px rgba(0,0,0,.45)!important;' +
        'max-width:calc(100vw - 40px)!important;';

      var label = document.createElement('span');
      label.textContent = '连心桥助手 v' + VERSION + ' 已注入';
      label.style.cssText = 'white-space:nowrap;font-weight:600;';
      d.appendChild(label);

      var self = this;
      d.appendChild(this.btn('打开面板', function () {
        try { Panel.mount(); } catch (e) { self.err('面板挂载异常：' + e.message); }
      }, true));

      d.appendChild(this.btn('本站启用', function () {
        var h = location.hostname;
        var list = (Config.get('hosts') || []).slice();
        if (h && list.indexOf(h) === -1) list.push(h);
        Config.patch({ hosts: list, enabled: true });
        Logger.ok('已把 ' + h + ' 加入启用列表并开启自动学习');
      }));

      d.appendChild(this.btn('×', function () { self.dismiss(); }));

      root.appendChild(d);
      this.el = d;

      // 12 秒后自动收起，避免一直挡住页面
      setTimeout(function () {
        if (self.el && self.el.parentNode && !self.el.__keep) {
          self.el.style.setProperty('opacity', '0', 'important');
          self.el.style.setProperty('transition', 'opacity .4s', 'important');
          setTimeout(function () {
            if (self.el && self.el.parentNode) self.el.parentNode.removeChild(self.el);
            self.el = null;
          }, 450);
        }
      }, 12000);
    },

    err: function (msg) {
      if (!this.el) this.mount();
      if (!this.el) return;
      var sp = document.createElement('span');
      sp.textContent = msg;
      sp.style.cssText = 'color:#ffd9d9;white-space:nowrap;';
      this.el.appendChild(sp);
    }
  };

  /* ------------------------------------------------------------------ *
   * 点选采集：让用户直接点页面上的课程卡片，自动抓取结构与属性
   * 比在 DevTools 里手选准确得多
   * ------------------------------------------------------------------ */
  var Picker = {
    active: false,
    handler: null,

    start: function () {
      if (this.active) return 'already';
      this.active = true;
      var self = this;
      Logger.warn('点选模式已开启：请在页面上点击那门课程卡片，点完自动结束');
      Status.set('点选模式：点击课程卡片');
      this.handler = function (e) {
        try {
          var path = (e.composedPath && e.composedPath()) || [];
          for (var i = 0; i < path.length; i++) {
            var n = path[i];
            if (n && n.id && /^lxq-/.test(n.id)) return;   // 点到自己面板就忽略
          }
        } catch (err) {}
        try { e.preventDefault(); } catch (err) {}
        try { e.stopPropagation(); } catch (err) {}
        try { e.stopImmediatePropagation(); } catch (err) {}
        self.capture(e.target);
        self.stop();
        return false;
      };
      document.addEventListener('mousedown', function (ev) {
        if (self.active) { try { ev.preventDefault(); ev.stopPropagation(); } catch (err) {} }
      }, true);
      document.addEventListener('click', this.handler, true);
      return 'started';
    },

    stop: function () {
      this.active = false;
      if (this.handler) { try { document.removeEventListener('click', this.handler, true); } catch (e) {} }
      this.handler = null;
      Status.set('待机');
    },

    capture: function (el) {
      if (!el) return null;
      var chain = [], node = el;
      for (var i = 0; i < 5 && node && node !== document.body; i++) {
        var attrs = [];
        if (node.attributes) {
          for (var j = 0; j < node.attributes.length; j++) {
            var a = node.attributes[j];
            if (/^data-|^id$|^href$|^class$|^onclick$/i.test(a.name)) {
              attrs.push(a.name + '="' + String(a.value).slice(0, 60) + '"');
            }
          }
        }
        chain.push({
          level: i + 1,
          tag: node.tagName,
          cls: String(node.className || ''),
          attrs: attrs,
          text: txt(node).slice(0, 80),
          html: String(node.outerHTML || '').slice(0, 1500)
        });
        node = node.parentElement;
      }
      Queue.lastPick = chain;
      var report = chain.map(function (c) {
        return '【第' + c.level + '层】' + c.tag + (c.cls ? '.' + c.cls : '') + '\n' +
          (c.attrs.length ? '  属性: ' + c.attrs.join(' ') + '\n' : '') +
          '  文本: ' + c.text + '\n' +
          '  HTML: ' + c.html;
      }).join('\n\n');
      Logger.ok('已抓取 ' + chain.length + ' 层结构（含文本与属性）');
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(report).then(function () {
            Logger.ok('已复制到剪贴板，直接粘贴发给我即可');
          }, function () { Logger.info(report.slice(0, 300)); });
        } else {
          Logger.info(report.slice(0, 300));
        }
      } catch (e) { Logger.info(report.slice(0, 300)); }
      try { console.log('%c[连心桥] 卡片结构\n' + report, 'color:#2f7ad0'); } catch (e) {}
      return chain;
    }
  };

  /* ------------------------------------------------------------------ *
   * 标签页标题心跳：不用打开面板也能看出脚本是否活着
   * 标题前缀形如 【连 2x c2/3】，一旦停止更新说明脚本被冻结/卸载
   * ------------------------------------------------------------------ */
  var TitleBeat = {
    base: '',
    started: false,
    beat: function () {
      try {
        if (!Config.get('enabled')) { this.clear(); return; }
        var cur = document.title || '';
        if (!this.started) {
          this.base = cur.replace(/^【连[^】]*】\s*/, '');
          this.started = true;
        }
        var ch = '';
        try { ch = Chapter.text().replace('章节 ', 'c'); } catch (e) {}
        var tag = '【连 ' + Number(Config.get('rate') || 1) + 'x' + (ch ? ' · ' + ch : '') + '】';
        document.title = tag + this.base;
      } catch (e) {}
    },
    clear: function () {
      try {
        if (this.started) document.title = this.base;
      } catch (e) {}
    }
  };

  /* ------------------------------------------------------------------ *
   * 诊断浮层：不用 Shadow DOM、全内联 !important 样式
   * 用来排除“样式被站点全局 CSS 压掉”这一种可能
   * ------------------------------------------------------------------ */
  var Diag = {
    el: null,
    show: function () {
      if (this.el && this.el.parentNode) {
        try { this.el.style.setProperty('display', 'block', 'important'); } catch (e) {}
        return this.el;
      }
      var d = document.createElement('div');
      d.id = 'lxq-diag';
      d.style.cssText =
        'position:fixed!important;left:12px!important;top:12px!important;z-index:2147483647!important;' +
        'background:#0d131c!important;color:#cfe0f5!important;border:1px solid #2f7ad0!important;' +
        'border-radius:8px!important;padding:10px 12px!important;max-width:560px!important;' +
        'font:12px/1.65 ui-monospace,Menlo,Consolas,monospace!important;white-space:pre-wrap!important;' +
        'box-shadow:0 10px 30px rgba(0,0,0,.55)!important;';

      var q = Queue.load();
      var total = 0, done = 0;
      if (q && q.items) {
        total = q.items.length;
        for (var i = 0; i < q.items.length; i++) { if (q.items[i].completed) done++; }
      }
      var tabs = {};
      try { tabs = Queue.findTabs(); } catch (e) {}

      var lines = [
        '连心桥助手 诊断   v' + VERSION,
        '站点          ' + location.hostname,
        '白名单        ' + (hostAllowed() ? '命中' : '未命中'),
        'video 元素    ' + (document.querySelector('video') ? '有' : '无'),
        '面板          ' + (Panel.mounted ? '已挂载' : '未挂载'),
        '启动球        ' + (document.getElementById('lxq-launcher') ? '已挂载' : '未挂载'),
        '必修 Tab      ' + (tabs.req ? txt(tabs.req) : '未找到') + (tabs.reqCount ? '（标注 ' + tabs.reqCount + ' 门）' : ''),
        '选修 Tab      ' + (tabs.opt ? txt(tabs.opt) : '未找到'),
        '队列          ' + (total ? total + ' 门，已完成 ' + done : '未扫描'),
        '渲染模式      ' + (document.documentMode ? 'IE 兼容模式（扩展无效）' : '标准内核'),
        'UA            ' + String(navigator.userAgent).slice(0, 88),
        '',
        '操作：点右下角「连」球开面板；网址加 ?lxq=1 强制展开；?lxq=diag=1 再看一次本面板'
      ];
      d.textContent = lines.join('\n');
      document.documentElement.appendChild(d);
      this.el = d;
      return d;
    }
  };

  // 判定“这门课真的打不开”的先决条件：
  // 环境必须稳定（没在熔断、本页不是刚加载的、失败次数足够），
  // 否则环境抖动会把正常课程批量误标成跳过。
  function canMarkFailed(item) {
    try {
      if (isStorming()) return false;
      if (Number(sessionStorage.getItem('lxq_fail_cool_v1') || 0) > Date.now()) return false;
      var st = (typeof Queue !== 'undefined' && Queue.load) ? Queue.load() : null;
      return !!item && (item.attempts || 0) >= 3;
    } catch (e) { return false; }
  }

  // 熔断状态按截止时间动态判定，过期即自动解除（不再用启动时的快照）
  function isStorming() {
    try {
      return Number(sessionStorage.getItem('lxq_storm_until_v1') || 0) > Date.now();
    } catch (e) { return false; }
  }

  var bootedFlag = false;
  /* ------------------------------------------------------------------ *
   * 党员专题学习（opt-in：默认关闭，点面板「党员专题学习」按钮才触发）
   * 流程：专题培训列表 /special → 找「全区党员专题线上培训」→ /special/<id>
   *       → 读该班学时信息 → 自动锁定学习区并开始学习
   * 找不到：提示用户自己打开党员专题页面，再点按钮（若本页已是党员专题则直接开始）
   * ------------------------------------------------------------------ */
  var Party = {
    NAME: '全区党员专题线上培训',
    FLOW_KEY: 'lxq_party_flow_v1',
    TTL: 30 * 60 * 1000,
    _busy: false,

    flow: function () {
      try {
        var f = JSON.parse(sessionStorage.getItem(this.FLOW_KEY) || 'null');
        if (!f || !f.t || Date.now() - f.t > this.TTL) return null;
        return f;
      } catch (e) { return null; }
    },
    setFlow: function (f) { try { sessionStorage.setItem(this.FLOW_KEY, JSON.stringify(f)); } catch (e) {} },
    clearFlow: function () { try { sessionStorage.removeItem(this.FLOW_KEY); } catch (e) {} },

    // 「全区党员专题线上培训」匹配：排除「全区基层党组织书记专题线上培训」那张
    matchName: function (name) {
      var t = String(name || '').replace(/\s+/g, '');
      if (!t || t.indexOf('书记') >= 0) return false;
      if (t === this.NAME) return true;
      return t.indexOf('党员') >= 0 && t.indexOf('专题') >= 0 && t.indexOf('培训') >= 0;
    },

    // 当前 URL 所属专题班 id：/special/<id>，或 /detail/<course>?classId=<id>
    urlClassId: function () {
      var m = location.pathname.match(/^\/special\/([^\/?#]+)/);
      if (m) return m[1];
      try { return new URLSearchParams(location.search).get('classId') || ''; } catch (e) { return ''; }
    },

    detail: function (classId) {
      return Net.api('/api/v5/edu/classes-v2/get-online-class-detail', { classId: classId }).then(function (j) {
        return (j && j.data) || null;
      });
    },

    classList: function () {
      return Net.api('/api/v5/edu/offline-classes/get-class-list', { page: 1, limit: 100, classType: 'online' }).then(function (j) {
        var d = j && j.data;
        if (Array.isArray(d)) return d;
        if (d && Array.isArray(d.rows)) return d.rows;
        if (d && Array.isArray(d.list)) return d.list;
        if (d && Array.isArray(d.records)) return d.records;
        return [];
      });
    },

    statsOf: function (data) {
      var arr = [];
      (data.courseList || []).forEach(function (u) { (u.courseArr || []).forEach(function (c) { arr.push(c); }); });
      var out = { name: data.name || this.NAME, total: arr.length, reqTotal: 0, reqDone: 0, reqCredit: 0, reqCreditDone: 0,
        progress: Number(data.myClassProgress) || 0, completeCredit: Number(data.completeCourseCredit) || 0,
        requiredCredit: Number(data.requiredCredit) || 0, totalCredit: Number(data.totalCredit) || 0,
        currentTitle: '', currentPct: 0, electTotal: 0, electCredit: 0 };
      arr.forEach(function (c) {
        if (!c.isRequired) { out.electTotal++; out.electCredit += Number(c.credit) || 0; return; }
        out.reqTotal++;
        var cr = Number(c.credit) || 0;
        out.reqCredit += cr;
        var pct = c.myCourseProgress == null ? 0 : Number(c.myCourseProgress) || 0;
        if (pct >= 99.5) { out.reqDone++; out.reqCreditDone += cr; }
        else if (!out.currentTitle || (pct > 0 && out.currentPct <= 0)) {
          out.currentTitle = String(c.name || ''); out.currentPct = pct;
        }
      });
      return out;
    },

    /* ---------- 党员专题进度看板（成功读到过学时才显示） ---------- */
    STATS_KEY: 'lxq_party_stats_v1',
    _statsBusy: false,
    _statsLast: null,
    _statsTimer: null,

    statsLoad: function () {
      try {
        var s = JSON.parse(localStorage.getItem(this.STATS_KEY) || 'null');
        if (!s || !s.reqTotal) return null;
        var uid = Net.userId();
        if (s.uid && uid && s.uid !== uid) return null;      // 换账号不显示上一个账号的党员进度
        return s;
      } catch (e) { return null; }
    },
    statsSave: function (s) {
      this._statsLast = s;
      try { localStorage.setItem(this.STATS_KEY, JSON.stringify(s)); } catch (e) {}
      try { Bus.emit('party-stats', s); } catch (e) {}
      return s;
    },
    saveStats: function (id, data) {
      var s = this.statsOf(data);
      s.id = id;
      s.uid = Net.userId();
      s.at = Date.now();
      return this.statsSave(s);
    },
    isCurrentClass: function () {
      try {
        var st = Queue.load();
        var id = localStorage.getItem('lxq_party_class_v1') || '';
        return !!(id && st && st.classId === id);
      } catch (e) { return false; }
    },
    // 党员专题学习时，把状态栏里的「必修课 x/y 完成…」换成带学时的进度
    decorateStat: function (base) {
      if (!this.isCurrentClass()) return base;
      var s = this.statsLoad();
      if (!s) return base;
      var f1 = function (n) { return (Math.round(Number(n) * 10) / 10).toFixed(1); };
      var pct = Number(s.progress) || 0;
      var pctTxt = String(Math.round(pct * 100) / 100);
      var items = (Queue.load() || {}).items || [];
      var nx = null;
      for (var i = 0; i < items.length; i++) { if (!items[i].completed && !items[i].skipped) { nx = items[i]; break; } }
      var out = '党员专题 ' + s.reqDone + '/' + s.reqTotal + ' 门 · ' +
        f1(s.reqCreditDone) + '/' + f1(s.reqCredit) + ' 学时 · ' + pctTxt + '%';
      if (s.reqDone >= s.reqTotal) out += ' · 已完成';
      else if (nx) out += ' · 下一门：' + String(nx.title || '').slice(0, 14);
      return out;
    },

    // 刷新党员专题进度：点按钮读到时 / 学完一门回清单时 / 每 10 分钟
    refreshStats: function () {
      var self = this;
      var id = '';
      try { id = localStorage.getItem('lxq_party_class_v1') || ''; } catch (e) {}
      if (!id) return Promise.resolve(null);
      if (this._statsBusy) return Promise.resolve(this._statsLast || this.statsLoad());
      this._statsBusy = true;
      return this.detail(id).then(function (data) {
        self._statsBusy = false;
        if (!data || !self.matchName(data.name)) return null;
        var old = self.statsLoad();
        var s = self.saveStats(id, data);
        if (!old || old.reqDone !== s.reqDone || Math.abs((Number(old.reqCreditDone) || 0) - s.reqCreditDone) > 0.001 ||
            Math.abs((Number(old.progress) || 0) - s.progress) > 0.001) {
          Logger.ok('党员专题学习进度：已完成 ' + s.reqDone + '/' + s.reqTotal + ' 门 · ' +
            (Math.round(s.reqCreditDone * 10) / 10).toFixed(1) + '/' + (Math.round(s.reqCredit * 10) / 10).toFixed(1) +
            ' 学时 · ' + s.progress + '%');
        }
        return s;
      }, function (err) {
        self._statsBusy = false;
        Logger.dbg('党员专题学时刷新失败：' + ((err && err.message) || err));
        return null;
      });
    },
    initProgress: function () {
      var self = this;
      var id = '';
      try { id = localStorage.getItem('lxq_party_class_v1') || ''; } catch (e) {}
      if (!id) return;                        // 从没开启过党员专题：不请求、不显示
      setTimeout(function () { try { self.refreshStats(); } catch (e) {} }, 4000);
      if (this._statsTimer) clearInterval(this._statsTimer);
      this._statsTimer = setInterval(function () { try { self.refreshStats(); } catch (e) {} }, 600000);
    },

    // 已经在党员专题页面：确认班名 → 记学时 → 锁定学习区 + 开始学习
    begin: function (id, data) {
      var s = this.statsOf(data);
      this.clearFlow();
      try { localStorage.setItem('lxq_party_class_v1', id); } catch (e) {}
      s.id = id;
      s.uid = Net.userId();
      s.at = Date.now();
      this.statsSave(s);
      Logger.ok('党员专题学习：' + s.name + ' · 必修 ' + s.reqTotal + ' 门 / ' + s.reqCredit + ' 学时' +
        ' · 已完成 ' + s.reqDone + ' 门 / ' + s.reqCreditDone + ' 学时 · 总进度 ' + s.progress + '%');
      if (s.reqDone >= s.reqTotal && s.reqTotal > 0) Logger.info('党员专题学习：必修课已全部完成');
      Queue.stage = 'req';
      Queue.optTried = false;
      Queue.selfTried = false;
      Queue.selfDone = false;
      Queue.clearAllDone();
      try {
        var st = Queue.load() || {};
        st.stage = 'req';
        Queue.state = st;
        Queue.save();
      } catch (e) {}
      Queue.setArea();
      Config.patch({ enabled: true });
      Logger.ok('党员专题学习：已自动开始学习');
      Engine.kick();
      return s;
    },

    verifyAndBegin: function (id, fromClick) {
      var self = this;
      if (this._busy) { Logger.info('党员专题学习：正在处理中，请稍候…'); return; }
      this._busy = true;
      this.detail(id).then(function (data) {
        self._busy = false;
        if (!data || !self.matchName(data.name)) {
          if (fromClick) {
            Logger.warn('党员专题学习：当前不是党员专题页面，去「专题培训」列表里查找…');
            self.startFind();
          } else {
            self.clearFlow();
            try { Config.patch({ partyMode: false }); } catch (e) {}
            Logger.warn('党员专题学习：当前页面不是党员专题学习页面');
          }
          return;
        }
        // 在课程播放页（/detail/...?classId=...）点的按钮：先回专题班清单页，
        // 否则把当前 detail URL 记成 learning area（listUrl）会失去清单地址。
        if (!/^\/special\/[^\/?#]+/.test(location.pathname)) {
          self.setFlow({ step: 'enter', id: id, t: Date.now() });
          Logger.info('党员专题学习：正在进入「' + (data.name || self.NAME) + '」专题页面…');
          Queue.navigate(location.origin + '/special/' + id);
          return;
        }
        self.begin(id, data);
      }, function (err) {
        self._busy = false;
        self.clearFlow();
        try { Config.patch({ partyMode: false }); } catch (e) {}
        Logger.warn('党员专题学习：读取学时信息失败（' + ((err && err.message) || err) + '），请刷新后再点「党员专题学习」');
        Status.set('党员专题信息读取失败，请刷新后再点「党员专题学习」');
      });
    },

    doFind: function () {
      var self = this;
      if (this._busy) return;
      this._busy = true;
      Logger.info('党员专题学习：正在「专题培训」列表中查找「' + this.NAME + '」…');
      this.classList().then(function (arr) {
        self._busy = false;
        var cand = null;
        for (var i = 0; i < arr.length; i++) {
          var x = arr[i] || {};
          if (!self.matchName(x.name)) continue;
          if (Number(x.classStatus) === 2) continue;          // 已结束的旧班不要
          cand = x;
          if (String(x.name || '').replace(/\s+/g, '') === self.NAME) break;
        }
        if (!cand) {
          self.clearFlow();
          try { Config.patch({ partyMode: false }); } catch (e) {}
          Logger.warn('党员专题学习：未找到「' + self.NAME + '」板块。请你在「专题培训」页面里自己打开党员专题学习，然后点面板上的「党员专题学习」按钮。');
          Status.set('未找到党员专题学习板块：请手动打开后，再点「党员专题学习」');
          return;
        }
        self.setFlow({ step: 'enter', id: cand.id, t: Date.now() });
        Logger.ok('党员专题学习：找到「' + (cand.name || self.NAME) + '」，正在进入…');
        Queue.navigate(location.origin + '/special/' + cand.id);
      }, function (err) {
        self._busy = false;
        self.clearFlow();
        try { Config.patch({ partyMode: false }); } catch (e) {}
        Logger.warn('党员专题学习：读取专题列表失败（' + ((err && err.message) || err) + '），请稍后再点一次');
        Status.set('党员专题列表读取失败，请再点「党员专题学习」');
      });
    },

    startFind: function () {
      this.setFlow({ step: 'find', t: Date.now() });
      if (/^\/special\/?$/.test(location.pathname)) this.doFind();
      else Queue.navigate(location.origin + '/special');
    },

    // 面板「党员专题学习」按钮 → 打开模式并开始查
    click: function () {
      Config.patch({ partyMode: true });
      Logger.ok('党员专题学习：模式已打开，开始查找「' + this.NAME + '」');
      if (this._busy) { Logger.info('党员专题学习：正在处理中，请稍候…'); return; }
      var id = this.urlClassId();
      if (id) { this.verifyAndBegin(id, true); return; }
      this.startFind();
    },

    // 页面加载后接着上一次点击的流程（只有点过按钮才会留下 flow）
    resume: function () {
      if (!Config.get('partyMode')) return;
      var f = this.flow();
      if (!f) return;
      if (f.step === 'find') {
        if (/^\/special\/?$/.test(location.pathname)) this.doFind();
        return;
      }
      if (f.step === 'enter' && f.id) {
        var id = this.urlClassId();
        if (id && id === f.id) this.verifyAndBegin(f.id, false);
      }
    }
  };

  function boot() {
    if (bootedFlag) return;
    bootedFlag = true;

    // 刷新风暴熔断：60 秒内加载超过 3 次就停手 30 分钟
    try {
      SafeReload.boot();
      if (isStorming()) {
        Logger.err('检测到刷新风暴：进入熔断，期间不自动刷新、不推进队列（到期自动解除）');
        Status.set('刷新风暴熔断中');
      }
    } catch (e) {}

    // 恢复本标签页的历史日志（跨课程、跨刷新保留）
    try {
      var hist = LogStore.load(true);
      for (var hi = 0; hi < hist.length; hi++) LOGS.push(hist[hi]);
      if (hist.length) {
        LOGS.push({ t: Date.now(), level: 'info', msg: '—— 新增会话（已恢复本标签页历史 ' + hist.length + ' 条）——' });
      }
    } catch (e) {}
    // 顶层监听子框架状态
    if (IS_TOP) {
      window.addEventListener('message', function (e) {
        var d = e.data;
        if (!d || d.__lxq !== true) return;
        if (d.kind === 'status') Bus.emit('frame-status', d);
      });
    }

    // ---- 黑匣子：启动记录与“上次是否异常中断”判定 ----
    try {
      var lastBeat = Blackbox.lastBeat();
      var gapSec = lastBeat ? Math.round((Date.now() - lastBeat.t) / 1000) : -1;
      Blackbox.add('boot', {
        href: location.pathname,
        ver: VERSION,
        gapSec: gapSec,
        prevHref: lastBeat && lastBeat.d ? lastBeat.d.href : null
      }, true);
      if (gapSec > 90) {
        Blackbox.add('crash', { gapSec: gapSec, prevHref: lastBeat && lastBeat.d ? lastBeat.d.href : null }, true);
        Logger.warn('上次运行中断：心跳停在 ' + gapSec + ' 秒前（' + (lastBeat && lastBeat.d ? lastBeat.d.href : '?') +
          '）。可能是标签页被浏览器冻结、脚本被卸载或浏览器重启');
      }
    } catch (e) {}

    // 每 30 秒写一次心跳，含面板与队列状态
    setInterval(function () {
      try {
        var _nowBeat = Date.now();
        if (Blackbox._lastBeat && _nowBeat - Blackbox._lastBeat > 45000) {
          Blackbox.add('throttle', { gap: Math.round((_nowBeat - Blackbox._lastBeat) / 1000), href: location.pathname }, true);
        }
        Blackbox._lastBeat = _nowBeat;
        Blackbox.add('beat', {
          href: location.pathname,
          run: Config.get('enabled'),
          inArea: (function () { try { return Queue.inArea(); } catch (e) { return null; } })(),
          area: (function () { try { var st = Queue.load(); return st && st.area ? String(st.area).slice(0, 80) : ''; } catch (e) { return ''; } })(),
          closed: Panel.isClosed(),
          items: (function () { try { var st = Queue.load(); return st && st.items ? st.items.length : 0; } catch (e) { return 0; } })(),
          stalled: Queue.stalled || 0,
          mountTries: Panel.mountAttempts || 0,
          ch: Chapter.text(),
          panel: (Panel.mounted ? 'mounted' : 'none'),
          panelAlive: (function () { try { return Panel.isAlive(); } catch (e) { return null; } })(),
          remounts: Panel.remounts || 0,
          stage: Queue.stage,
          rate: Number(Config.get('rate') || 1)
        }, true);
        TitleBeat.beat();
      } catch (e) {}
    }, 30000);

    // 正常离开页面时留一条结束记录，用来区分“正常跳转”和“被冻结”
    try {
      window.addEventListener('pagehide', function () {
        try { Blackbox.add('end', { href: location.pathname, reason: 'pagehide' }, true); } catch (e) {}
      });
    } catch (e) {}

    // 刚从前一门课回到清单：立即扫描并继续，不等引擎慢慢探测
    try {
      var ret = JSON.parse(sessionStorage.getItem('lxq_return_v1') || 'null');
      sessionStorage.removeItem('lxq_return_v1');
      if (ret && Date.now() - ret.t < 300000 && Config.get('enabled')) {
        Logger.ok('检测到刚从课程页返回（' + (ret.why || '') + '），自动扫描清单并继续');
        // 面板强制展开（尊重“本站不再显示”）
        setTimeout(function () {
          try {
            if (Config.get('showPanel') && !Panel.isClosed()) {
              Panel.mount();
              if (!Panel.mounted) Logger.warn('回清单后面板未展开，稍后由自愈重试');
            }
          } catch (e) {}
        }, 500);
        setTimeout(function () { try { Queue.resumeOnList(1); } catch (e) {} }, 1500);
        setTimeout(function () { try { Queue.resumeOnList(1); } catch (e) {} }, 5000);  // 兜底二次
      }
    } catch (e) {}

    try {
      var stq = Queue.load();
      if (stq && stq.allDone) {
        Queue.allDone = true;
        Logger.info('历史记录：该账号所有课程已学完（如平台新增课程，点「开始学习」可重新开始）');
      }
      if (stq && stq.stage) Queue.stage = stq.stage;   // 恢复阶段（req/opt/self）

      // 网络自学阶段：不在 /course 就自动跳过去（带冷却，避免来回跳）
      if (Queue.stage === 'self' && !/\/course/i.test(location.pathname) && Config.get('enabled')) {
        var goAt = 0;
        try { goAt = Number(sessionStorage.getItem('lxq_self_nav_v1') || 0); } catch (e) {}
        if (Date.now() - goAt > 30000) {
          try { sessionStorage.setItem('lxq_self_nav_v1', String(Date.now())); } catch (e) {}
          Logger.info('当前是网络自学阶段，跳转到精品课程页');
          setTimeout(function () { try { location.href = location.origin + '/course'; } catch (e) {} }, 1200);
        }
      }

      // 自愈：若被标记“全部完成”但网络自学还没满，解除锁定并进入网络自学
      if (Queue.allDone && Config.get('autoSelf')) {
        Queue.allDone = false;
        var s2 = Queue.load() || {};
        s2.allDone = false;
        s2.stage = 'self';
        Queue.state = s2;
        Queue.save();
        Queue.stage = 'self';
        Logger.info('必修/选修已完成 → 解除“全部完成”锁定，进入网络自学阶段');
        if (!/\/course/i.test(location.pathname)) {
          setTimeout(function () { try { Queue.enterStage('self'); } catch (e) {} }, 1500);
        }
      }
      // 精品课程页一律按「网络自学」处理，避免把精品课程当成必修课去学
      if (/\/course/i.test(location.pathname)) Queue.stage = 'self';
    } catch (e) {}

    // 占用检测：另一个标签页在跑时本页不参与
    if (IS_TOP && SingleTab.occupied()) {
      Logger.warn('检测到已有另一个学习页面正在运行脚本，本页不参与自动化，避免两个页面互相干扰');
      Logger.info('如需在此页运行，请先关闭另一个学习页面并刷新本页，或点「刷新并解锁」');
      Status.set('另一标签页正在运行');
    }
    try {
      window.addEventListener('pagehide', function () { try { SingleTab.release(); } catch (e) {} });
      window.addEventListener('beforeunload', function () { try { SingleTab.release(); } catch (e) {} });
    } catch (e) {}

    // 倍速自愈：配置是 2x 等大于 1 的倍速但锁被关掉 → 重新上锁
    try {
      var rCfg = Number(Config.get('rate')) || 1;
      if (rCfg > 1 && !Config.get('lockRate')) {
        Config.patch({ lockRate: true });
        Logger.ok('检测到倍速配置为 ' + rCfg + 'x 但锁被关闭，已重新上锁');
      }
    } catch (e) {}

    // 恢复上次同步的精品课程数据（避免刷新后丢失已完成记录）
    try {
      var selfSt = JSON.parse(localStorage.getItem('lxq_self_v1') || 'null');
      if (selfSt) {
        if (selfSt.panel) SelfStudy._panel = selfSt.panel;
        (selfSt.ids || []).forEach(function (id) { SelfStudy._doneIds[id] = 1; });
        if (selfSt.list && selfSt.list.length) SelfStudy._list = selfSt.list;
        SelfStudy._at = selfSt.at || 0;
      }
    } catch (e) {}

    // 学时看板：启动后取一次，之后每 10 分钟兜底
    try { Credit.init(); } catch (e) {}

    // 党员专题学习：点过「党员专题学习」后，页面加载/跳转回来继续查找或开始
    try { Party.resume(); } catch (e) {}
    // 党员专题进度：成功读过学时才显示；每 10 分钟随学时看板一起刷新
    try { Party.initProgress(); } catch (e) {}

    // 精品课程页：自动拉取学分面板与课程列表
    if (/\/course/i.test(location.pathname) || Queue.stage === 'self') {
      setTimeout(function () { try { SelfStudy.sync(true); } catch (e) {} }, 2500);
    }

    Nav.init();
    Guard.init();

    if (IS_TOP) {
      // 横幅最先出现：任何页面都会显示「已注入 vX.Y.Z」，12 秒后自动收起
      setTimeout(function () { try { Banner.mount(); } catch (e) {} }, 300);
      // 多重延时挂载：有的页面 SPA 渲染慢，早挂会被覆盖
      [0, 800, 2000, 4000].forEach(function (delay) {
        setTimeout(function () {
          try {
            if (Config.get('showPanel') && Panel.shouldMount()) Panel.mount();
            Panel.mountLauncher();
          } catch (e) {}
        }, delay);
      });
      // 立即监听 DOM 变化 + 每秒兜底自愈
      try { Panel.watch(); } catch (e) {}
      setInterval(function () { try { Panel.heal(); } catch (e) {} }, 1000);
    }

    // 显式 ?lxq=0 才永久隐藏
    if (/[?&]lxq=0/.test(location.search)) {
      try { Panel.closeHerePermanent(); } catch (e) {}
    }
    // 旧的永久拉黑（历史版本点 × 留下的）自动解除，避免面板永久消失
    if (IS_TOP && Panel.isClosedPermanent() && !/[?&]lxq=0/.test(location.search)) {
      try {
        Panel.reopen();
        Blackbox.add('panelRecover', { host: location.hostname }, true);
        Logger.ok('本站曾被永久隐藏（旧版 × 按钮留下），已自动解除');
      } catch (e) {}
    }

    // 曾被点过 ×（本站不再显示）时，不要让面板永远消失：自动恢复一次并说明
    if (IS_TOP && Panel.isClosed() && Config.get('enabled')) {
      try {
        var closedList = Panel.closedHosts().filter(function (h) { return h !== location.hostname; });
        localStorage.setItem('lxq_auto_closed_hosts_v1', JSON.stringify(closedList));
        Logger.ok('本站曾被标记为「不再显示」，已自动恢复面板（如需隐藏请再点 ×）');
      } catch (e) {}
    }

    if (IS_TOP && Config.get('showPanel')) {
      // 圆球无条件挂（除非本站被手动关闭），保证任何页面都能看到入口
      setTimeout(function () { Panel.mountLauncher(); }, 400);
      if (Panel.shouldMount()) setTimeout(function () { Panel.mount(); }, 600);
    }

    if (/[?&]lxq=diag/.test(location.search)) {
      try { Diag.show(); } catch (e) {}
    }

    // 注入诊断：控制台一眼看清“脚本跑没跑、为什么没面板”
    Logger.info('已注入 v' + VERSION +
      ' · 站点=' + location.hostname +
      ' · 白名单=' + (hostAllowed() ? '命中' : '未命中') +
      ' · 视频=' + (document.querySelector('video') ? '有' : '无'));

    // 首次启动引导
    if (hostAllowed() && !Config.get('enabled')) {
      Logger.info('已识别为学习站点，但自动化开关未打开（面板里点「开始」）。');
    }

    if (Config.get('enabled') || (hostAllowed() && Config.get('autoplay'))) {
      if (Config.get('enabled')) {
        Logger.ok('自动学习启动（v' + VERSION + '，' + FRAME_ID + '）');
        Engine.ensure();
      }
    }

    Bus.on('config', function (c) {
      if (c.enabled) Engine.ensure();
      else Status.set('已暂停（开关关闭）');
    });

    // 供控制台手动调试
    var api = {
      version: VERSION,
      config: function () { return Config.all(); },
      set: function (p) { return Config.patch(p); },
      start: function () { Queue.clearAllDone(); Queue.setArea(); Config.patch({ enabled: true }); Engine.kick(); },
      stop: function () { Config.patch({ enabled: false }); },
      next: function () { Navigator.next(); },
      queue: Queue,
      scanQueue: function () { return Queue.build(true); },
      report: function () { return Queue.report(); },
      reportText: function () { return Queue.reportText(); },
      panelState: function () {
        return {
          mounted: Panel.mounted,
          alive: Panel.isAlive(),
          launcher: !!(Panel.launcher && Panel.launcher.isConnected),
          closed: Panel.isClosed(),
          inArea: Queue.inArea()
        };
      },
      panel: function (on) {
        if (on === false) { Panel.unmount(); return 'hidden'; }
        Panel.mount();
        return 'shown';
      },
      hostAllowed: hostAllowed,
      hours: Hours,
      pick: function () { return Picker.start(); },
      pickResult: function () { return Queue.lastPick || null; },
      stage: function () { return Queue.stage; },
      engine: Engine,
      chapters: function () { return Chapter.items(true); },
      diag: function () { return Diag.show(); },
      blackbox: function () { return Blackbox.snapshot(); },
      blackboxText: function () { return JSON.stringify(Blackbox.snapshot(), null, 1); },
      saveBlackbox: function (tag) { return Blackbox.save(tag || 'manual'); },
      unlock: function () { try { SingleTab.release(true); } catch (e) {} return 'released'; },
      reload: function () {
        try { SingleTab.release(true); } catch (e) {}
        SafeReload.do('手动刷新并解锁');
        return 'reloading';
      },
      stage: function () { return Queue.stage; },
      eta: function () { try { return ETA.read(Video.find()); } catch (e) { return null; } },
      logs: function () { return LOGS.slice(-80); },
      singleTab: SingleTab,
      apiDump: function () { return Net.saveCaptures(); },
      apiUrls: function () { return (Net.urls || []).slice(); },
      apiList: ApiList,
      credit: Credit,
      party: Party,
      safeReload: SafeReload,
      storming: isStorming,
      selfSync: function () {
        return SelfStudy.sync(true).then(function () {
          return { panel: SelfStudy._panel, courses: (SelfStudy._list || []).length };
        });
      },
      selfStats: function () {
        var t = SelfStudy.target();
        var list = (SelfStudy._list && SelfStudy._list.length) ? SelfStudy._list : SelfStudy.parse();
        var earned = SelfStudy.earned();
        return { total: list.length, earned: earned, target: t, reached: earned >= t };
      },
      injectCapture: function (url, body) { Net.capture(url, body, ''); return (Net.captures || []).length; },
      apiCaptures: function () { return (Net.captures || []).map(function (c) { return { url: c.url, len: c.len, head: c.body.slice(0, 200) }; }); },
      status: function () { return Status.line; },
      dump: function () { return Net.dump(); }
    };
    window.__LXQ__ = api;              // 沙箱内可见
    try { PAGE.__LXQ__ = api; } catch (e) {}   // 页面控制台也可见
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
    // SPA 站点常见：DOMContentLoaded 早于播放器初始化，延迟再补一次
    setTimeout(function () { try { boot(); } catch (e) {} }, 3000);
  } else {
    boot();
    setTimeout(function () { try { boot(); } catch (e) {} }, 3000);
  }
})();
