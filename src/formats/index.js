import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import { makeBook } from 'foliate-js/view.js'
import { makeTextBook } from './text.js'
import { makeDocxBook } from './docx.js'

const asset = p => new URL(import.meta.env.BASE_URL + 'pdfjs/' + p, location.href).href
pdfjsLib.GlobalWorkerOptions.workerSrc = asset('pdf.worker.min.mjs')
export { pdfjsLib }

export const FORMAT_LABEL = {
    epub: 'EPUB', mobi: 'MOBI', azw3: 'AZW3', pdf: 'PDF', docx: 'DOCX',
    txt: 'TXT', fb2: 'FB2', cbz: 'CBZ',
}

export const ACCEPT = '.epub,.mobi,.azw,.azw3,.prc,.pdf,.docx,.txt,.text,.fb2,.fbz,.cbz'

const stripExt = name => name.replace(/\.(fb2\.zip|[^.]+)$/i, '')

const readHead = async (file, n = 68) => new Uint8Array(await file.slice(0, n).arrayBuffer())

export async function detectFormat(file) {
    const name = file.name.toLowerCase()
    const ext = name.split('.').pop()
    const head = await readHead(file)
    const ascii = (from, len) => String.fromCharCode(...head.subarray(from, from + len))
    if (ascii(0, 5) === '%PDF-') return 'pdf'
    if (ascii(60, 8) === 'BOOKMOBI') return ext === 'azw3' ? 'azw3' : 'mobi'
    const isZip = head[0] === 0x50 && head[1] === 0x4b
    if (isZip) {
        if (ext === 'docx') return 'docx'
        if (ext === 'cbz') return 'cbz'
        if (ext === 'fbz' || name.endsWith('.fb2.zip')) return 'fb2'
        return 'epub'
    }
    if (ext === 'fb2') return 'fb2'
    if (ext === 'pdf') return 'pdf'
    if (['txt', 'text'].includes(ext)) return 'txt'
    if (['mobi', 'azw', 'azw3', 'prc'].includes(ext)) return 'mobi'
    if (ext === 'doc') throw new Error('暂不支持旧版 .doc 格式，请另存为 .docx 后再导入')
    // unknown extension: treat as text if it looks like text
    const isBinary = head.some(b => b === 0)
    if (!isBinary) return 'txt'
    throw new Error('不支持的文件格式')
}

export async function loadPdf(file) {
    const data = new Uint8Array(await file.arrayBuffer())
    return pdfjsLib.getDocument({
        data,
        cMapUrl: asset('cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: asset('standard_fonts/'),
        wasmUrl: asset('wasm/'),
        iccUrl: asset('iccs/'),
    }).promise
}

// Returns { kind: 'pdf', pdf } or { kind: 'reflow', book }
export async function openDocument(file, format) {
    const title = stripExt(file.name)
    switch (format) {
        case 'pdf': return { kind: 'pdf', pdf: await loadPdf(file) }
        case 'txt': return { kind: 'reflow', book: await makeTextBook(file, title) }
        case 'docx': return { kind: 'reflow', book: await makeDocxBook(file, title) }
        default: {
            // foliate-js sniffs EPUB / MOBI / AZW3 / FB2 / CBZ by content & lowercase extension
            const rawName = file.name ?? `${title}.${format}`
            const lowerExtName = rawName.replace(/\.[^.]+$/, m => m.toLowerCase())
            const named = (file instanceof File && file.name === lowerExtName)
                ? file
                : new File([file], lowerExtName, { type: file.type })
            return { kind: 'reflow', book: await makeBook(named) }
        }
    }
}

const langString = x => {
    if (!x) return ''
    if (typeof x === 'string') return x
    if (Array.isArray(x)) return x.map(langString).filter(Boolean).join('、')
    if (x.name) return langString(x.name)
    return x[Object.keys(x)[0]] ?? ''
}

const canvasToBlob = (canvas, type = 'image/jpeg', q = 0.85) =>
    new Promise(r => canvas.toBlob(r, type, q))

// downscale large covers so the shelf stays light
async function shrinkCover(blob, maxW = 360) {
    try {
        const bmp = await createImageBitmap(blob)
        const scale = Math.min(1, maxW / bmp.width)
        const c = document.createElement('canvas')
        c.width = Math.round(bmp.width * scale)
        c.height = Math.round(bmp.height * scale)
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
        bmp.close?.()
        return await canvasToBlob(c)
    } catch { return blob }
}

export async function extractMeta(file, format) {
    const fallback = stripExt(file.name)
    const meta = { title: fallback, author: '', cover: null }
    try {
        if (format === 'pdf') {
            const pdf = await loadPdf(file)
            try {
                const { info } = await pdf.getMetadata().catch(() => ({}))
                if (info?.Title && info.Title.trim().length > 1 && !/^untitled|^microsoft word/i.test(info.Title)) meta.title = info.Title.trim()
                if (info?.Author) meta.author = info.Author.trim()
                meta.pages = pdf.numPages
                try {
                    const page = await pdf.getPage(1)
                    const vp0 = page.getViewport({ scale: 1 })
                    const viewport = page.getViewport({ scale: 360 / vp0.width })
                    const canvas = document.createElement('canvas')
                    canvas.width = Math.floor(viewport.width); canvas.height = Math.floor(viewport.height)
                    await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise
                    meta.cover = await canvasToBlob(canvas)
                } catch (coverErr) {
                    console.warn('PDF cover render skipped:', coverErr)
                }
            } finally {
                pdf.loadingTask?.destroy?.()
            }
        } else if (format === 'txt' || format === 'docx') {
            // generated typographic cover; title from the file name
            if (format === 'docx') {
                const { book } = await openDocument(file, format)
                meta.title = book.metadata.title || fallback
                book.destroy?.()
            }
        } else {
            const { book } = await openDocument(file, format)
            meta.title = langString(book.metadata?.title) || fallback
            meta.author = langString(book.metadata?.author)
            const cover = await Promise.resolve(book.getCover?.()).catch(() => null)
            if (cover) meta.cover = await shrinkCover(cover)
            book.destroy?.()
        }
    } catch (e) {
        console.error('metadata extraction failed:', e)
        if (format === 'pdf') throw new Error(`无法解析该 PDF 文件 (${e?.message || e})`)
        if (['epub', 'mobi', 'azw3'].includes(format)) throw new Error('无法解析该电子书文件，可能已损坏或带有 DRM 保护')
    }
    return meta
}
