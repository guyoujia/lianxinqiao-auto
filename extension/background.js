// 后台 service worker：只做两件事——首次安装写默认配置、点击图标时提示当前页状态。
const CFG_KEY = 'lxq_auto_config_v1';

const DEFAULTS = {
  enabled: false,
  hosts: ['lianxinqiao', 'nmgy.gov.cn', 'nmgdj.gov.cn', 'nmgdj.com.cn', 'nmgtvu.cn', 'nmgdx.gov.cn', 'localhost', '127.0.0.1'],
  autoplay: true,
  mute: true,
  rate: 1,
  lockRate: true,
  autoNext: true,
  killDialog: true,
  keepVisible: true,
  idleJitter: true,
  quizGuard: true,
  autoPickSingle: false,
  stallTimeout: 20,
  maxMinutes: 0,
  showPanel: true
};

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.local.get(CFG_KEY);
  if (!cur[CFG_KEY]) {
    await chrome.storage.local.set({ [CFG_KEY]: DEFAULTS });
  }
});
