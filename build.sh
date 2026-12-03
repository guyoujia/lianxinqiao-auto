#!/usr/bin/env bash
# 把根目录的脚本同步进扩展目录，保证两种装法代码一致
set -euo pipefail
cd "$(dirname "$0")"
cp lianxinqiao.user.js extension/lianxinqiao.user.js
node --check extension/lianxinqiao.user.js
echo "已同步：extension/lianxinqiao.user.js"
