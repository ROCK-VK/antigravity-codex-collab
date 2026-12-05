#!/usr/bin/env sh
# 一键安装或更新 Antigravity Codex 协作插件 (codex-collab) — macOS / Linux
# 用法：
#   1. 本地克隆仓库后运行：sh ./install.sh
#   2. 远程一键安装：CODEX_COLLAB_REPO="owner/repo" curl -fsSL https://raw.githubusercontent.com/<OWNER>/<REPO>/main/install.sh | sh

set -eu

REPO="${CODEX_COLLAB_REPO:-ROCK-VK/antigravity-codex-collab}"
BRANCH="${CODEX_COLLAB_BRANCH:-main}"
TARGET_DIR="${CODEX_COLLAB_TARGET:-$HOME/.gemini/config/plugins/codex-collab}"

copy_bundle() {
  src="$1"
  dst="$2"
  mkdir -p "$dst"
  for item in plugin.json mcp_config.json README.md requirements.txt pyproject.toml LICENSE assets bin codex_collab rules skills; do
    if [ -e "$src/$item" ]; then
      rm -rf "$dst/$item"
      cp -R "$src/$item" "$dst/$item"
    fi
  done
  if [ -f "$dst/bin/launch.mjs" ]; then
    chmod +x "$dst/bin/launch.mjs"
  fi
}

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd || true)"
if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/plugin.json" ] && [ -d "$SCRIPT_DIR/codex_collab" ]; then
  echo "[codex-collab] 正在从本地目录安装到 $TARGET_DIR ..."
  copy_bundle "$SCRIPT_DIR" "$TARGET_DIR"
else
  if [ -z "$REPO" ]; then
    echo "[codex-collab] 错误：远程安装请先设置 CODEX_COLLAB_REPO='owner/repo'，或在已克隆的仓库目录中直接运行 sh ./install.sh。" >&2
    exit 1
  fi
  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT
  TAR_URL="https://github.com/$REPO/archive/refs/heads/$BRANCH.tar.gz"
  echo "[codex-collab] 正在下载 $TAR_URL ..."
  curl -fsSL "$TAR_URL" -o "$TMP_DIR/repo.tar.gz"
  tar -xzf "$TMP_DIR/repo.tar.gz" -C "$TMP_DIR"
  EXTRACTED="$(find "$TMP_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [ -z "$EXTRACTED" ] || [ ! -f "$EXTRACTED/plugin.json" ]; then
    echo "[codex-collab] 错误：下载内容中未找到 plugin.json，请检查仓库与分支名。" >&2
    exit 1
  fi
  echo "[codex-collab] 正在安装到 $TARGET_DIR ..."
  copy_bundle "$EXTRACTED" "$TARGET_DIR"
fi

if command -v agy >/dev/null 2>&1; then
  echo "[codex-collab] 正在使用 agy 校验插件完整性..."
  agy plugin validate --strict "$TARGET_DIR"
fi

echo ""
echo "[codex-collab] 安装完成！目录：$TARGET_DIR"
echo "首次在 Antigravity 打开「Codex 协作」时会自动准备 Python 依赖（约 10–30 秒），之后秒开。"
echo "请确保本机已登录官方 Antigravity 与官方 Codex 客户端（无需填写任何 API Key）。"
