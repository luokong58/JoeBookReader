import jschardet from 'jschardet'
import { makeHtmlBook, escapeHTML } from './htmlbook.js'

// ---------- encoding detection (UTF-8 / UTF-16 / GBK / Big5 / Shift_JIS ...) ----------
const ENCODING_MAP = {
    'gb2312': 'gb18030', 'gbk': 'gb18030', 'gb18030': 'gb18030', 'hz-gb-2312': 'gb18030',
    'big5': 'big5', 'shift_jis': 'shift_jis', 'euc-jp': 'euc-jp', 'iso-2022-jp': 'iso-2022-jp',
    'euc-kr': 'euc-kr', 'utf-16le': 'utf-16le', 'utf-16be': 'utf-16be',
    'windows-1252': 'windows-1252', 'iso-8859-1': 'windows-1252', 'ascii': 'utf-8',
    'windows-1251': 'windows-1251', 'koi8-r': 'koi8-r', 'iso-8859-2': 'iso-8859-2',
    'windows-1250': 'windows-1250', 'iso-8859-5': 'iso-8859-5', 'iso-8859-7': 'iso-8859-7',
    'windows-1253': 'windows-1253', 'iso-8859-8': 'iso-8859-8', 'windows-1255': 'windows-1255',
    'tis-620': 'windows-874', 'utf-8': 'utf-8',
}

const cjkRatio = str => {
    const sample = str.slice(0, 20000)
    if (!sample.length) return 0
    const cjk = sample.match(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/g)?.length ?? 0
    const bad = sample.match(/\ufffd/g)?.length ?? 0
    return (cjk - bad * 5) / sample.length
}

export function detectAndDecode(buffer) {
    const bytes = new Uint8Array(buffer)
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
        return { text: new TextDecoder('utf-8').decode(bytes.subarray(3)), encoding: 'UTF-8' }
    if (bytes[0] === 0xff && bytes[1] === 0xfe)
        return { text: new TextDecoder('utf-16le').decode(bytes.subarray(2)), encoding: 'UTF-16LE' }
    if (bytes[0] === 0xfe && bytes[1] === 0xff)
        return { text: new TextDecoder('utf-16be').decode(bytes.subarray(2)), encoding: 'UTF-16BE' }

    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' }
    } catch { /* not valid UTF-8 */ }

    const sample = bytes.subarray(0, 65536)
    let bin = ''
    for (let i = 0; i < sample.length; i += 8192)
        bin += String.fromCharCode.apply(null, sample.subarray(i, i + 8192))
    let guess = 'gb18030'
    try {
        const { encoding } = jschardet.detect(bin) ?? {}
        const mapped = encoding && ENCODING_MAP[encoding.toLowerCase()]
        if (mapped) guess = mapped
    } catch { /* ignore */ }

    // Chinese GBK text is often mis-detected as a single-byte Latin encoding.
    if (!['gb18030', 'big5', 'shift_jis', 'euc-jp', 'euc-kr'].includes(guess)) {
        const gbText = new TextDecoder('gb18030').decode(bytes)
        if (cjkRatio(gbText) > 0.15) return { text: gbText, encoding: 'GB18030' }
    }
    let text
    try { text = new TextDecoder(guess).decode(bytes) }
    catch { text = new TextDecoder('gb18030').decode(bytes); guess = 'gb18030' }
    return { text, encoding: guess.toUpperCase() }
}

// ---------- chapter detection ----------
const NUM = '0-9０-９零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟'
const HEADING_RE = new RegExp(
    `^(?:第[${NUM}]+[章节回卷集部篇幕话]`
    + `|卷[${NUM}]+`
    + `|(?:chapter|part|book|volume)\\s+(?:[0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\\b`
    + `|(?:序章|序言|序|楔子|引子|引言|前言|后记|尾声|终章|番外|附录|大结局|prologue|epilogue|preface|introduction)(?=$|[\\s:：·.、—-]))`,
    'i')

const isHeading = line => line.length <= 50 && HEADING_RE.test(line)

const CJK_END = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]$/
const CJK_START = /^[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/

const toParagraphs = lines => {
    const nonBlank = lines.filter(l => l.trim()).length
    const blank = lines.length - nonBlank
    const avgLen = lines.reduce((a, l) => a + l.length, 0) / Math.max(1, nonBlank)
    // Hard-wrapped text (e.g. Project Gutenberg): paragraphs are separated by blank lines.
    const blockMode = blank > nonBlank * 0.12 && avgLen < 90 && !lines.some(l => /^[\u3000]{2}|^\s{2,}\S/.test(l) && CJK_START.test(l.trim()))
    const paras = []
    if (blockMode) {
        let cur = ''
        for (const raw of lines) {
            const line = raw.trim()
            if (!line) { if (cur) paras.push(cur); cur = ''; continue }
            if (!cur) cur = line
            else cur += (CJK_END.test(cur) && CJK_START.test(line) ? '' : ' ') + line
        }
        if (cur) paras.push(cur)
    } else {
        for (const raw of lines) {
            const line = raw.replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
            if (line) paras.push(line)
        }
    }
    return paras
}

const MAX_CHARS = 60000
const CHUNK_CHARS = 20000

const buildChapter = (title, paras) => {
    let html = title ? `<h2 class="chapter-title">${escapeHTML(title)}</h2>` : ''
    let textLength = 0
    for (const p of paras) {
        html += `<p>${escapeHTML(p)}</p>`
        textLength += p.length
    }
    return { title, html, textLength }
}

const splitBySize = (title, paras, size, labelFn) => {
    const out = []
    let buf = [], len = 0
    const flush = () => {
        if (!buf.length) return
        out.push(buildChapter(labelFn(out.length, title), buf))
        buf = []; len = 0
    }
    for (const p of paras) {
        buf.push(p); len += p.length
        if (len >= size) flush()
    }
    flush()
    return out
}

export function textToChapters(text) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n')
    const marks = []
    for (let i = 0; i < lines.length; i++) {
        const t = lines[i].replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
        if (t && isHeading(t)) marks.push({ line: i, title: t })
    }

    const chapters = []
    if (marks.length >= 2) {
        const pre = toParagraphs(lines.slice(0, marks[0].line))
        if (pre.join('').length > 0) chapters.push(...splitBySize('', pre, MAX_CHARS, i => i ? `开篇（${i + 1}）` : '开篇'))
        marks.forEach((m, k) => {
            const end = k + 1 < marks.length ? marks[k + 1].line : lines.length
            const paras = toParagraphs(lines.slice(m.line + 1, end))
            const total = paras.reduce((a, p) => a + p.length, 0)
            if (total > MAX_CHARS)
                chapters.push(...splitBySize(m.title, paras, CHUNK_CHARS * 2, (i, t) => i ? `${t}（${i + 1}）` : t))
            else chapters.push(buildChapter(m.title, paras))
        })
    } else {
        const paras = toParagraphs(lines)
        chapters.push(...splitBySize('', paras, CHUNK_CHARS, i => `第 ${i + 1} 部分`))
        // the generated label shouldn't be shown as a big heading inside the text
        for (const ch of chapters) ch.html = ch.html.replace(/^<h2 class="chapter-title">.*?<\/h2>/, '')
    }
    if (!chapters.length) chapters.push({ title: '正文', html: '<p class="plain">（空文档）</p>', textLength: 1 })
    return chapters
}

export async function makeTextBook(file, title) {
    const { text, encoding } = detectAndDecode(await file.arrayBuffer())
    const chapters = textToChapters(text)
    const book = makeHtmlBook({
        title, language: cjkRatio(text) > 0.05 ? 'zh' : 'en', chapters,
    })
    book.encoding = encoding
    return book
}
