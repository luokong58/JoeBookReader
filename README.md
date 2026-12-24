# JoeBookReader · 本地多格式电子书阅读器

支持在浏览器中本地离线阅读 **EPUB、MOBI、AZW3、PDF、DOCX、TXT、FB2、CBZ** 等常见电子书格式。所有文件仅保存在当前浏览器的本地存储（IndexedDB）中，不上传服务器。

## 快速开始（需要 Node.js 18+）

```bash
npm install     # 安装依赖并自动复制 pdf.js 运行时资源到 public/pdfjs/
npm run dev     # 启动开发服务器（默认 http://localhost:5173）
npm run build   # 构建生产版本到 dist/
```

## 本地离线静态启动（构建后）

运行 `npm run build` 生成 `dist/` 目录后，可通过项目自带的零依赖启动脚本在本地离线打开：

- **Windows**：直接双击 `start-windows.bat`
- **macOS**：直接双击 `start-macos.command`（如提示权限或未验证开发者，可在终端运行 `bash start-macos.command`）
- **Linux**：终端运行 `bash start-macos.command`

启动后会自动打开默认浏览器访问 `http://127.0.0.1:4173`（只需本机装有 **Node.js** 或 **Python 3** 其中任意一个即可）。

## 快捷键一览

| 快捷键 | 功能 |
| --- | --- |
| `←` / `→` / `空格` | 上一页 / 下一页 |
| `T` | 打开目录与书签侧边栏 |
| `B` | 添加 / 取消当前页书签 |
| `Ctrl+F` / `Cmd+F` | 全文搜索 |
| `F` | 全屏切换 |
| `Esc` | 关闭面板 / 返回书架 |
