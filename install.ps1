<#
.SYNOPSIS
    一键安装或更新 Antigravity Codex 协作插件 (codex-collab)。
.DESCRIPTION
    支持两种运行方式：
    1. 本地仓库运行：.\install.ps1
    2. 远程一键安装：irm https://raw.githubusercontent.com/<OWNER>/<REPO>/main/install.ps1 | iex
       （可通过 $env:CODEX_COLLAB_REPO="owner/repo" 指定 GitHub 仓库）
#>

[CmdletBinding()]
param(
    [string]$Repo = $(if ($env:CODEX_COLLAB_REPO) { $env:CODEX_COLLAB_REPO } else { 'ROCK-VK/antigravity-codex-collab' }),
    [string]$Branch = $(if ($env:CODEX_COLLAB_BRANCH) { $env:CODEX_COLLAB_BRANCH } else { 'main' }),
    [string]$TargetDir = (Join-Path $HOME '.gemini\config\plugins\codex-collab')
)

$ErrorActionPreference = 'Stop'

function Copy-PluginDir {
    param([string]$SourceRoot, [string]$DestRoot)
    New-Item -ItemType Directory -Force -Path $DestRoot | Out-Null
    $items = @('plugin.json', 'mcp_config.json', 'README.md', 'requirements.txt', 'pyproject.toml', 'LICENSE', 'assets', 'bin', 'codex_collab', 'rules', 'skills')
    foreach ($name in $items) {
        $src = Join-Path $SourceRoot $name
        if (-not (Test-Path $src)) { continue }
        $dst = Join-Path $DestRoot $name
        if (Test-Path $src -PathType Container) {
            if (Test-Path $dst) {
                Remove-Item -Recurse -Force $dst -ErrorAction SilentlyContinue
            }
            Copy-Item -Recurse -Force $src $dst
        } else {
            Copy-Item -Force $src $dst
        }
    }
}

$scriptDir = if ($PSScriptRoot) { $PSScriptRoot } else { '' }
if ($scriptDir -and (Test-Path (Join-Path $scriptDir 'plugin.json')) -and (Test-Path (Join-Path $scriptDir 'codex_collab'))) {
    Write-Host "[codex-collab] 正在从本地目录安装到 $TargetDir ..."
    Copy-PluginDir -SourceRoot $scriptDir -DestRoot $TargetDir
} else {
    if (-not $Repo) {
        throw "远程安装需要提供 -Repo 'owner/repo' 或设置环境变量 CODEX_COLLAB_REPO，或在已克隆的仓库目录中直接运行 .\install.ps1。"
    }
    $zipUrl = "https://github.com/$Repo/archive/refs/heads/$Branch.zip"
    $tmpRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("codex-collab-install-" + [Guid]::NewGuid().ToString('N'))
    $zipFile = Join-Path $tmpRoot 'repo.zip'
    New-Item -ItemType Directory -Force -Path $tmpRoot | Out-Null
    try {
        Write-Host "[codex-collab] 正在下载 $zipUrl ..."
        Invoke-WebRequest -Uri $zipUrl -OutFile $zipFile -UseBasicParsing
        Expand-Archive -Path $zipFile -DestinationPath $tmpRoot -Force
        $extracted = Get-ChildItem -Path $tmpRoot -Directory | Select-Object -First 1
        if (-not $extracted -or -not (Test-Path (Join-Path $extracted.FullName 'plugin.json'))) {
            throw "下载的压缩包中未找到 plugin.json，请检查仓库地址和分支名。"
        }
        Write-Host "[codex-collab] 正在安装到 $TargetDir ..."
        Copy-PluginDir -SourceRoot $extracted.FullName -DestRoot $TargetDir
    } finally {
        Remove-Item -Recurse -Force $tmpRoot -ErrorAction SilentlyContinue
    }
}

$agy = Get-Command agy -ErrorAction SilentlyContinue
if ($agy) {
    Write-Host "[codex-collab] 正在使用 agy 校验插件完整性..."
    & $agy.Source plugin validate --strict $TargetDir
}

Write-Host ""
Write-Host "[codex-collab] 安装完成！目录：$TargetDir" -ForegroundColor Green
Write-Host "首次在 Antigravity 打开「Codex 协作」时会自动准备 Python 依赖（约 10–30 秒），之后秒开。"
Write-Host "请确保本机已登录官方 Antigravity 与官方 Codex 客户端（无需填写任何 API Key）。"
