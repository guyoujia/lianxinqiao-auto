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
  # -c credential.helper= ：Windows Git 自带 credential-helper-selector 会弹窗卡住；URL 里已带 token
  git -c credential.helper= push -q origin main && echo "已推送：https://github.com/guyoujia/lianxinqiao-auto"
  git remote set-url origin "https://github.com/guyoujia/lianxinqiao-auto.git"
else
  echo "未找到 token（~/.lxq-github-token），跳过推送"
fi
