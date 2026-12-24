#!/usr/bin/env node
// Zero-dependency local static server for JoeBookReader (Node.js built-ins only).
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exec } from 'node:child_process'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dist')
const HOST = '127.0.0.1'
const DEFAULT_PORT = 4173

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.wasm': 'application/wasm',
    '.bcmap': 'application/octet-stream',
    '.pfb': 'application/octet-stream',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
}

if (!fs.existsSync(ROOT)) {
    console.error('未找到 dist 目录，请先运行 npm install && npm run build')
    process.exit(1)
}

const server = http.createServer((req, res) => {
    const cleanUrl = (req.url || '/').split('?')[0]
    let rel = decodeURIComponent(cleanUrl)
    if (rel === '/') rel = '/index.html'
    const full = path.resolve(ROOT, '.' + rel)
    if (!full.startsWith(ROOT)) {
        res.writeHead(403).end('Forbidden')
        return
    }
    fs.stat(full, (err, stat) => {
        const target = (!err && stat.isFile()) ? full : path.join(ROOT, 'index.html')
        const ext = path.extname(target).toLowerCase()
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
        fs.createReadStream(target).pipe(res)
    })
})

function openBrowser(url) {
    const cmd = process.platform === 'win32'
        ? `start "" "${url}"`
        : process.platform === 'darwin'
            ? `open "${url}"`
            : `xdg-open "${url}"`
    exec(cmd, () => {})
}

function listen(port) {
    server.once('error', err => {
        if (err.code === 'EADDRINUSE' && port < DEFAULT_PORT + 50) listen(port + 1)
        else { console.error(err); process.exit(1) }
    })
    server.listen(port, HOST, () => {
        const url = `http://${HOST}:${port}`
        console.log('==============================================')
        console.log(`  JoeBookReader 已启动: ${url}`)
        console.log('  关闭此窗口即可停止服务 (Ctrl+C)')
        console.log('==============================================')
        if (!process.argv.includes('--no-open')) openBrowser(url)
    })
}

listen(DEFAULT_PORT)
