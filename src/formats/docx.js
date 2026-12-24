import mammoth from 'mammoth'
import { makeHtmlBook } from './htmlbook.js'

// Converts .docx -> HTML with mammoth, then splits into chapters on headings.
export async function makeDocxBook(file, fallbackTitle) {
    const arrayBuffer = await file.arrayBuffer()
    const { value: html } = await mammoth.convertToHtml({ arrayBuffer }, {
        styleMap: [
            "p[style-name='Title'] => h1.doc-title:fresh",
            "p[style-name='标题'] => h1.doc-title:fresh",
            "p[style-name='Subtitle'] => p.subtitle:fresh",
        ],
    })
    const container = document.createElement('div')
    container.innerHTML = html

    // paragraphs in Word documents usually carry their own spacing
    container.querySelectorAll('p').forEach(p => {
        if (!p.textContent.trim() && !p.querySelector('img')) p.remove()
        else p.classList.add('plain')
    })

    const docTitle = container.querySelector('h1.doc-title')?.textContent.trim()
    const levels = ['H1', 'H2', 'H3']
    const splitTag = levels.find(tag =>
        container.querySelectorAll(`${tag.toLowerCase()}:not(.doc-title)`).length >= 2)

    const chapters = []
    const textLen = nodes => nodes.reduce((a, n) => a + (n.textContent?.length ?? 0), 0)
    const pushChapter = (title, nodes) => {
        if (!nodes.length) return
        const html = nodes.map(n => n.outerHTML ?? n.textContent).join('')
        chapters.push({ title, html, textLength: textLen(nodes) })
    }

    const nodes = Array.from(container.childNodes)
    if (splitTag) {
        let curTitle = docTitle || '开篇', cur = []
        for (const n of nodes) {
            if (n.nodeName === splitTag && !n.classList?.contains('doc-title')) {
                pushChapter(curTitle, cur)
                curTitle = n.textContent.trim() || '无标题'
                cur = [n]
            } else cur.push(n)
        }
        pushChapter(curTitle, cur)
    } else {
        // no structure: chunk by size so huge documents stay responsive
        let cur = [], len = 0, part = 1
        for (const n of nodes) {
            cur.push(n); len += n.textContent?.length ?? 0
            if (len > 20000) { pushChapter(`第 ${part++} 部分`, cur); cur = []; len = 0 }
        }
        pushChapter(part === 1 ? (docTitle || '正文') : `第 ${part} 部分`, cur)
    }
    if (!chapters.length) chapters.push({ title: '正文', html: '<p class="plain">（空文档）</p>', textLength: 1 })

    const text = container.textContent
    const zh = (text.slice(0, 5000).match(/[\u4e00-\u9fff]/g)?.length ?? 0) > 50
    return makeHtmlBook({ title: docTitle || fallbackTitle, language: zh ? 'zh' : 'en', chapters })
}
