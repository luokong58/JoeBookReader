// Copies pdf.js runtime assets (CJK cmaps, standard fonts, wasm decoders)
// into public/ so they are served statically by Vite.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const src = join(root, 'node_modules', 'pdfjs-dist')
const dest = join(root, 'public', 'pdfjs')

if (!existsSync(src)) process.exit(0)
mkdirSync(dest, { recursive: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const from = join(src, dir)
    if (existsSync(from)) cpSync(from, join(dest, dir), { recursive: true })
}
const worker = join(src, 'legacy', 'build', 'pdf.worker.min.mjs')
if (existsSync(worker)) cpSync(worker, join(dest, 'pdf.worker.min.mjs'))
console.log('[copy-pdfjs] assets copied to public/pdfjs')
