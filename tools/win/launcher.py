#!/usr/bin/env python
"""Velxio 中文版 · Windows 桌面版本地服务。

一个进程同时提供两件事：
  * /api/*  —— 上游 FastAPI 后端（编译、库管理、新闻等）
  * 其余路径 —— 打包好的前端 dist（SPA，找不到的路径回退 index.html）

Electron 只负责开窗口，真正的服务在这里。也可单独运行：

    runtime\\python\\python.exe runtime\\launcher.py --port 8001 --dist runtime\\dist

自检（CI 用，不依赖浏览器）：

    ... launcher.py --port 18765 --dist runtime\\dist --self-test
"""
from __future__ import annotations

import argparse
import os
import sys
import threading
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent

# Windows 控制台默认是 cp1252/cp936，打印中文会 UnicodeEncodeError。
# 统一把标准输出/错误改成 UTF-8；Electron 那边也按 UTF-8 解码。
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def _bootstrap_env() -> None:
    """在 import 后端之前把运行环境定好。"""
    os.environ.setdefault("VELXIO_NEWS", "off")
    os.environ.setdefault("PYTHONUTF8", "1")
    # 打包进来的 arduino-cli 优先
    cli_dir = HERE / "arduino-cli"
    if cli_dir.is_dir():
        os.environ["PATH"] = str(cli_dir) + os.pathsep + os.environ.get("PATH", "")
    # arduino-cli 的数据目录：优先用随包的内核（自检 / 直接运行），否则用户目录
    bundled = HERE / "arduino-data"
    if (bundled / "packages").is_dir():
        default_data = bundled
    else:
        base = Path(os.environ.get("VELXIO_ZH_DATA") or (Path(os.environ.get("LOCALAPPDATA", HERE)) / "velxio-zh"))
        default_data = base / "arduino-data"
    os.environ.setdefault("ARDUINO_DIRECTORIES_DATA", str(default_data))
    os.environ.setdefault("ARDUINO_DIRECTORIES_USER", str(default_data.parent / "arduino-user"))
    os.environ.setdefault("ARDUINO_DIRECTORIES_DOWNLOADS", str(default_data.parent / "arduino-downloads"))
    sys.path.insert(0, str(HERE / "backend"))


def build_app(dist: Path):
    from fastapi import FastAPI  # noqa: F401
    from starlette.exceptions import HTTPException
    from starlette.staticfiles import StaticFiles

    from app.main import app

    class SPAStaticFiles(StaticFiles):
        """静态文件 + SPA 回退：/editor 这类前端路由返回 index.html。"""

        async def get_response(self, path, scope):  # type: ignore[override]
            try:
                return await super().get_response(path, scope)
            except HTTPException as exc:
                if exc.status_code == 404:
                    return await super().get_response("index.html", scope)
                raise

    # 上游在 "/" 注册了一个返回 JSON 的 API 根，会和前端首页抢路径；挂载前摘掉。
    app.router.routes = [
        r
        for r in app.router.routes
        if not (getattr(r, "path", None) == "/" and "GET" in (getattr(r, "methods", None) or set()))
    ]
    app.mount("/", SPAStaticFiles(directory=str(dist), html=True), name="spa")
    return app


def _han_count(text: str) -> int:
    return sum(1 for ch in text if "\u4e00" <= ch <= "\u9fff")


def self_test(port: int, dist: Path) -> int:
    """不依赖浏览器，验证：后端就绪、SPA 能回退、构建产物里确实有中文。

    前端是客户端渲染，index.html 本身不含中文；真正的信号是
    <html lang="zh-CN"> 和打包进 assets/*.js 的 zh-cn 语言包。
    """
    import json

    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=10) as r:
            health = json.loads(r.read().decode("utf-8"))
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/", timeout=10) as r:
            html = r.read().decode("utf-8", "replace")
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/workspace/deep-link-test", timeout=10) as r:
            fallback = r.read().decode("utf-8", "replace")
    except Exception as exc:  # pragma: no cover - CI 诊断用
        print(f"[self-test] 请求失败：{exc}", flush=True)
        return 1

    ok = health.get("status") == "healthy"
    print(f"[self-test] /health = {health}", flush=True)

    lang_ok = 'lang="zh-CN"' in html
    print(f"[self-test] index.html {len(html)} 字节，lang=zh-CN: {lang_ok}", flush=True)
    ok = ok and lang_ok

    fallback_ok = fallback.lstrip().lower().startswith("<!doctype html")
    print(f"[self-test] 深链接回退 index.html: {fallback_ok}", flush=True)
    ok = ok and fallback_ok

    best = 0
    best_name = ""
    assets = dist / "assets"
    for f in assets.glob("*.js") if assets.is_dir() else []:
        try:
            n = _han_count(f.read_text(encoding="utf-8", errors="ignore"))
        except OSError:
            continue
        if n > best:
            best, best_name = n, f.name
    print(f"[self-test] 中文最多的 JS：{best_name or '无'}，汉字 {best} 个", flush=True)
    if best < 1000:
        print("[self-test] 前端包里中文太少，汉化可能没生效", flush=True)
        ok = False

    print("[self-test] 通过" if ok else "[self-test] 失败", flush=True)
    return 0 if ok else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Velxio 中文版本地服务")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--dist", default=str(HERE / "dist"))
    parser.add_argument("--self-test", action="store_true", help="启动后自检并退出")
    args = parser.parse_args()

    dist = Path(args.dist).resolve()
    if not (dist / "index.html").is_file():
        print(f"[launcher] 找不到前端构建：{dist / 'index.html'}", flush=True)
        return 2

    _bootstrap_env()
    os.environ.setdefault("FRONTEND_URL", f"http://{args.host}:{args.port}")

    import uvicorn

    app = build_app(dist)
    config = uvicorn.Config(
        app,
        host=args.host,
        port=args.port,
        log_level=os.environ.get("VELXIO_ZH_LOG", "info"),
        access_log=False,
        ws="websockets",
    )
    server = uvicorn.Server(config)

    if not args.self_test:
        server.run()
        return 0

    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    deadline = time.time() + 60
    while time.time() < deadline and not server.started:
        time.sleep(0.2)
    if not server.started:
        print("[self-test] 服务 60 秒内没起来", flush=True)
        return 1
    try:
        return self_test(args.port, dist)
    finally:
        server.should_exit = True
        thread.join(timeout=10)


if __name__ == "__main__":
    sys.exit(main())


