// Builds a foliate-js compatible "book" object from a list of HTML chapters.
// This lets TXT and DOCX files share the same paginator, TOC, search and
// progress tracking as EPUB/MOBI.

export const escapeHTML = s => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const BASE_CSS = `
body { margin: 0; }
h1.chapter-title, h2.chapter-title {
    font-size: 1.45em; font-weight: 600; line-height: 1.4;
    margin: 1.2em 0 1.4em; text-align: center; letter-spacing: .04em;
}
p { margin: 0 0 .65em; text-indent: 2em; }
p.plain { text-indent: 0; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
td, th { border: 1px solid rgba(128,128,128,.4); padding: .3em .5em; }
`

export function makeHtmlBook({ title, author = '', language = 'zh', chapters }) {
    const urls = []
    const sections = chapters.map((ch, index) => {
        const str = `<!DOCTYPE html><html lang="${language}"><head><meta charset="utf-8">`
            + `<title>${escapeHTML(ch.title ?? '')}</title><style>${BASE_CSS}</style></head>`
            + `<body>${ch.html}</body></html>`
        const blob = new Blob([str], { type: 'text/html' })
        const url = URL.createObjectURL(blob)
        urls.push(url)
        return {
            id: index,
            load: () => url,
            createDocument: () => new DOMParser().parseFromString(str, 'text/html'),
            // don't let inline image data dominate progress calculation
            size: Math.max(200, ch.textLength ?? blob.size),
            linear: 'yes',
        }
    })
    return {
        metadata: { title, author, language },
        dir: 'ltr',
        sections,
        toc: chapters.map((ch, i) => ({ label: ch.title, href: String(i) })),
        resolveHref: href => {
            const [a, b] = String(href).split('#')
            const index = a === '' ? 0 : Number(a)
            return { index: Number.isFinite(index) ? index : 0, anchor: doc => (b ? doc.getElementById(b) : null) }
        },
        splitTOCHref: href => String(href ?? '').split('#').map((x, i) => i === 0 ? Number(x) : x),
        getTOCFragment: (doc, id) => doc.getElementById(id),
        isExternal: href => /^\w+:/i.test(href),
        getCover: () => null,
        destroy: () => urls.forEach(u => URL.revokeObjectURL(u)),
    }
}
