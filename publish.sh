#!/bin/bash
# 发布：构建 → 同步到飞牛目录 → 提交并推送到 GitHub
# token 读取 ~/.lxq-github-token（在仓库外，不会被提交）
set -e
cd "$(dirname "$0")"

VER=$(grep -m1 '@version' lianxinqiao.user.js | awk '{print $3}')
TOKEN=$(cat "$HOME/.lxq-github-token" 2>/dev/null || true)

echo "=== 版本 v$VER ==="
./build.sh
./deploy.sh | tail -3

echo "=== 提交 ==="
git add -A
if git diff --cached --quiet; then
  echo "无变更，跳过提交"
else
  git commit -q -m "release: v$VER"
  echo "已提交：$(git log --oneline | head -1)"
fi

echo "=== 推送 GitHub ==="
if [ -n "$TOKEN" ]; then
  git remote set-url origin "https://guyoujia:${TOKEN}@github.com/guyoujia/lianxinqiao-auto.git"
  PUSH_OK=0
  if git push -q origin main; then
    PUSH_OK=1
  else
    # 这台机器的 DNS 偶尔把 github.com 解析到连不上的地址；换备用 IP 再试（只对本次 git 命令生效）
    echo "默认线路推送失败，尝试备用 GitHub IP…" >&2
    for IP in 20.205.243.166 140.82.112.3; do
      if git -c http.curloptResolve="github.com:443:${IP}" push -q origin main; then PUSH_OK=1; break; fi
    done
  fi
  git remote set-url origin "https://github.com/guyoujia/lianxinqiao-auto.git"
  if [ "$PUSH_OK" = "1" ]; then
    echo "已推送：https://github.com/guyoujia/lianxinqiao-auto"
  else
    echo "推送失败：网络不通；提交已在本地，稍后重试 git push origin main" >&2
    exit 1
  fi
else
  echo "未找到 token（~/.lxq-github-token），跳过推送"
fi
