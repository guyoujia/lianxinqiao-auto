// popup.js：读写 chrome.storage.local，并把配置推给当前标签页的内容脚本
const CFG_KEY = 'lxq_auto_config_v1';

const BOOLS = ['enabled', 'autoplay', 'mute', 'autoNext', 'killDialog', 'keepVisible', 'idleJitter', 'quizGuard', 'autoPickSingle', 'lockRate'];

let cfg = {};

function $(id) { return document.getElementById(id); }

function paint() {
  BOOLS.forEach((k) => { $(k).checked = !!cfg[k]; });
  $('rate').value = cfg.rate;
  $('rateV').textContent = Number(cfg.rate).toFixed(1) + 'x';
  $('maxMinutes').value = cfg.maxMinutes;
}

function read() {
  BOOLS.forEach((k) => { cfg[k] = $(k).checked; });
  cfg.rate = Number($('rate').value);
  cfg.maxMinutes = Number($('maxMinutes').value);
  return cfg;
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function pushToTab() {
  const tab = await activeTab();
  if (!tab || !tab.id) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'lxq-config', config: cfg });
  } catch (e) {
    // 内容脚本未注入（chrome:// 页面、扩展商店页等），忽略
  }
}

async function save() {
  read();
  await chrome.storage.local.set({ [CFG_KEY]: cfg });
  await pushToTab();
  $('save').textContent = '已保存';
  setTimeout(() => { $('save').textContent = '保存下发'; }, 1200);
}

async function init() {
  const o = await chrome.storage.local.get(CFG_KEY);
  cfg = o[CFG_KEY] || {};
  paint();

  const tab = await activeTab();
  const host = tab && tab.url ? new URL(tab.url).hostname : '—';
  $('host').textContent = host;

  const markPresets = (r) => {
    document.querySelectorAll('.pbtn').forEach((b) => {
      b.classList.toggle('on', Math.abs(Number(b.dataset.rate) - Number(r)) < 0.01);
    });
  };

  $('rate').addEventListener('input', () => {
    $('rateV').textContent = Number($('rate').value).toFixed(1) + 'x';
    markPresets($('rate').value);
  });

  markPresets(cfg.rate || 1);

  document.querySelectorAll('.pbtn').forEach((b) => {
    b.addEventListener('click', () => {
      $('rate').value = b.dataset.rate;
      $('rateV').textContent = Number(b.dataset.rate).toFixed(1) + 'x';
      markPresets(b.dataset.rate);
      read();
    });
  });

  BOOLS.concat(['rate', 'maxMinutes']).forEach((k) => {
    $(k).addEventListener('change', () => { read(); });
  });

  $('save').addEventListener('click', save);

  $('enableHere').addEventListener('click', async () => {
    read();
    if (host && host !== '—') {
      cfg.hosts = Array.from(new Set([...(cfg.hosts || []), host]));
    }
    cfg.enabled = true;
    $('enabled').checked = true;
    await chrome.storage.local.set({ [CFG_KEY]: cfg });
    await pushToTab();
    $('enableHere').textContent = '已启用';
  });
}

init();
