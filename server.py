#!/usr/bin/env python3
"""Zero-dependency local static server for JoeBookReader (Python 3 stdlib)."""
import functools
import http.server
import mimetypes
import os
import socket
import sys
import threading
import webbrowser

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist")
HOST = "127.0.0.1"
DEFAULT_PORT = 4173


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".html": "text/html; charset=utf-8",
        ".svg": "image/svg+xml",
        ".wasm": "application/wasm",
        ".json": "application/json; charset=utf-8",
        ".bcmap": "application/octet-stream",
        ".pfb": "application/octet-stream",
        ".icc": "application/octet-stream",
    }

    def log_message(self, format, *args):
        pass


def pick_port(start):
    for port in range(start, start + 50):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex((HOST, port)) != 0:
                return port
    return 0


def main():
    if not os.path.isdir(ROOT):
        print("未找到 dist 目录，请先运行 npm install && npm run build")
        sys.exit(1)

    no_open = "--no-open" in sys.argv
    port = pick_port(DEFAULT_PORT)
    handler = functools.partial(Handler, directory=ROOT)
    server = http.server.ThreadingHTTPServer((HOST, port), handler)
    actual_port = server.server_address[1]
    url = f"http://{HOST}:{actual_port}"

    print("=" * 46)
    print(f"  JoeBookReader 已启动: {url}")
    print("  关闭此窗口即可停止服务 (Ctrl+C)")
    print("=" * 46, flush=True)

    if not no_open:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止服务。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
