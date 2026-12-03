<#
    Velxio 中文版 · Docker 启动器（ESP32 可用）

    双击 start-docker.cmd 即可。逻辑：
      1. 检查 Docker Desktop 是否在运行
      2. 拉最新中文镜像
      3. 用命名卷起容器（数据、Arduino 内核、ccache 都持久化）
      4. 打开 http://localhost:3080

    参数：
      -Stop     停止并删除容器（卷保留）
      -Port 3081  换端口（默认 3080）
      -Image ghcr.io/xxffg/velxio-zh:latest  换镜像
#>
param(
    [switch]$Stop,
    [int]$Port = 3080,
    [string]$Image = "ghcr.io/xxffg/velxio-zh:latest"
)

$ErrorActionPreference = "Stop"
$Name = "velxio-zh"

function Fail($msg) {
    Write-Host ""
    Write-Host "  ✗ $msg" -ForegroundColor Red
    Write-Host ""
    Read-Host "按回车退出"
    exit 1
}

function Run($exe, [string[]]$argv, [switch]$AllowFail) {
    & $exe @argv
    if ($LASTEXITCODE -ne 0 -and -not $AllowFail) {
        Fail "$exe $($argv -join ' ') 失败（退出码 $LASTEXITCODE）"
    }
}

Write-Host ""
Write-Host "  Velxio 中文版 · Docker（ESP32 / STM32 仿真需要它）" -ForegroundColor Cyan
Write-Host "  ------------------------------------------------"

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail "没找到 docker 命令。请先安装 Docker Desktop：https://www.docker.com/products/docker-desktop/"
}

& docker info *> $null
if ($LASTEXITCODE -ne 0) {
    Fail "Docker 没有运行。请先启动 Docker Desktop（任务栏鲸鱼图标变绿），再双击本脚本。"
}

if ($Stop) {
    & docker rm -f $Name *> $null
    Write-Host "  已停止并删除容器 $Name（卷里的数据保留）" -ForegroundColor Green
    Read-Host "按回车退出"
    exit 0
}

Write-Host "  [1/3] 拉取镜像 $Image ..."
Run docker @("pull", $Image)

Write-Host "  [2/3] 启动容器（端口 $Port）..."
& docker rm -f $Name *> $null
Run docker @(
    "run", "-d", "--name", $Name,
    "-p", "${Port}:80",
    "-v", "velxio-zh-data:/app/data",
    "-v", "velxio-zh-arduino:/root/.arduino15",
    "-v", "velxio-zh-libs:/root/Arduino",
    "-v", "velxio-zh-ccache:/var/cache/ccache",
    "-v", "velxio-zh-build:/var/lib/velxio-build",
    $Image
)

Write-Host "  [3/3] 等待服务就绪（首次启动要装 Arduino 内核，可能要几分钟）..."
$url = "http://localhost:$Port/"
$ok = $false
for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
        if ($r.StatusCode -eq 200) { $ok = $true; break }
    } catch {
        # 还没起来，继续等
    }
}

if (-not $ok) {
    Write-Host "  服务 180 秒内没有响应。看日志：" -ForegroundColor Yellow
    Write-Host "    docker logs $Name" -ForegroundColor Yellow
} else {
    Write-Host "  就绪：$url" -ForegroundColor Green
    Start-Process $url
}

Write-Host ""
Write-Host "  常用命令：" -ForegroundColor DarkGray
Write-Host "    docker logs -f $Name      # 看日志" -ForegroundColor DarkGray
Write-Host "    docker stop $Name         # 停" -ForegroundColor DarkGray
Write-Host "    start-docker.cmd -Stop     # 停止并删除容器" -ForegroundColor DarkGray
Write-Host ""
Read-Host "按回车关闭此窗口（容器继续在后台运行）"
