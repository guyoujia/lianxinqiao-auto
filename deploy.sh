#!/usr/bin/env bash
# 发布到「飞牛同步 → 办公常用工具」，目录名带版本号：lianxinqiao-auto-v<版本>
# 只保留最新版本；删除旧版本前，先把「不属于本包」的用户文件救到 日志/回收-<版本>/
set -euo pipefail

SRC="$(cd "$(dirname "$0")" && pwd)"
# 同步目录：macOS 的飞牛同步路径；Windows 的飞牛同步映射在 X:\同步
# 可用 LXQ_SYNC_BASE 显式指定别的目录
if [ -z "${LXQ_SYNC_BASE:-}" ]; then
  if [ -d "/Users/tianwen/Library/CloudStorage/飞牛同步-同步/办公常用工具" ]; then
    LXQ_SYNC_BASE="/Users/tianwen/Library/CloudStorage/飞牛同步-同步/办公常用工具"
  elif [ -d "/x/同步/办公常用工具" ]; then
    LXQ_SYNC_BASE="/x/同步/办公常用工具"
  fi
fi
BASE="${LXQ_SYNC_BASE:-/Users/tianwen/Library/CloudStorage/飞牛同步-同步/办公常用工具}"
RESCUE_ROOT="$BASE/日志"

if [ ! -d "$BASE" ]; then
  echo "同步目录不存在：$BASE（可用 LXQ_SYNC_BASE 指定）" >&2
  exit 1
fi

VERSION="$(grep -m1 '@version' "$SRC/lianxinqiao.user.js" | awk '{print $3}')"
if [ -z "$VERSION" ]; then
  echo "读不到 @version，中止" >&2
  exit 1
fi

DEST="$BASE/lianxinqiao-auto-v$VERSION"
mkdir -p "$DEST"

if command -v rsync >/dev/null 2>&1; then
  rsync -a --delete \
    --exclude 'node_modules/' \
    --exclude '.git/' \
    --exclude '*.log' \
    --exclude '.DS_Store' \
    --exclude 'profile/' \
    --exclude 'shots/' \
    --exclude 'package-lock.json' \
    --exclude 'pnpm-lock.yaml' \
    "$SRC"/ "$DEST"/
else
  # Windows 的 Git Bash 没有 rsync：清空目标后整包复制，再删掉不该进发布包的内容
  rm -rf "$DEST"
  mkdir -p "$DEST"
  cp -a "$SRC"/. "$DEST"/
  rm -rf "$DEST/node_modules" "$DEST/.git" "$DEST/profile" "$DEST/shots"
  find "$DEST" -type f \( -name '*.log' -o -name '.DS_Store' -o -name 'package-lock.json' -o -name 'pnpm-lock.yaml' \) -delete
fi

echo "已发布 v$VERSION → $DEST"

# 包内应有的文件清单
EXPECTED="$(cd "$SRC" && find . -type f -not -path './node_modules/*' -not -path './.git/*' | sed 's|^\./||' | sort)"

# 删除无版本号的旧目录（同样先救文件）
if [ -d "$BASE/lianxinqiao-auto" ]; then
  OLDDIR="$BASE/lianxinqiao-auto"
else
  OLDDIR=""
fi

# 旧版本目录：先救再删
for d in "$BASE"/lianxinqiao-auto-v*; do
  [ -d "$d" ] || continue
  [ "$d" = "$DEST" ] && continue

  RESCUE="$RESCUE_ROOT/回收-$(basename "$d")"
  ( cd "$d" && find . -type f -not -path './node_modules/*' | sed 's|^\./||' ) | while IFS= read -r f; do
    [ -z "$f" ] && continue
    if ! printf '%s\n' "$EXPECTED" | grep -qxF "$f"; then
      mkdir -p "$RESCUE"
      cp -p "$d/$f" "$RESCUE/" 2>/dev/null && \
        echo "已救出用户文件：$(basename "$d")/$f → 日志/回收-$(basename "$d")/"
    fi
  done

  rm -rf "$d"
  echo "已删除旧版本：$(basename "$d")"
done

if [ -n "$OLDDIR" ]; then
  RESCUE="$RESCUE_ROOT/回收-lianxinqiao-auto"
  ( cd "$OLDDIR" && find . -type f | sed 's|^\./||' ) | while IFS= read -r f; do
    [ -z "$f" ] && continue
    if ! printf '%s\n' "$EXPECTED" | grep -qxF "$f"; then
      mkdir -p "$RESCUE"
      cp -p "$OLDDIR/$f" "$RESCUE/" 2>/dev/null && echo "已救出用户文件：lianxinqiao-auto/$f"
    fi
  done
  rm -rf "$OLDDIR"
  echo "已删除无版本号目录：lianxinqiao-auto"
fi

echo "当前目录："
ls -1d "$BASE"/lianxinqiao-auto* 2>/dev/null | sed 's|.*/|  |'
if [ -d "$RESCUE_ROOT" ] && [ -n "$(ls -A "$RESCUE_ROOT" 2>/dev/null)" ]; then
  echo "救出的用户文件在：$RESCUE_ROOT"
fi
