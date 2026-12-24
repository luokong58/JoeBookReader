import 'foliate-js/view.js'

export const FONT_STACKS = {
    original: null,
    serif: '"Noto Serif SC","Source Han Serif SC","Source Han Serif CN","Songti SC","STSong","SimSun",Georgia,"Times New Roman",serif',
    sans: '"PingFang SC","Noto Sans SC","Source Han Sans SC","Microsoft YaHei","Hiragino Sans GB","Helvetica Neue",Arial,sans-serif',
    kai: '"Kaiti SC","STKaiti","KaiTi","BiauKai","AR PL UKai CN",serif',
}

export const THEMES = {
    night: { bg: '#16171a', fg: '#ffffff', link: '#e8a87c', dark: true },
    paper: { bg: '#fbf8f2', fg: '#2a2520', link: '#b4472b', dark: false },
    sepia: { bg: '#f1e4c8', fg: '#4b3a26', link: '#9c4a1f', dark: false },
    green: { bg: '#dcebd6', fg: '#22352a', link: '#2f6b47', dark: false },
}

const makeCSS = s => {
    const t = THEMES[s.theme] ?? THEMES.night
    const font = FONT_STACKS[s.font]
    return `
    html {
        color-scheme: ${t.dark ? 'dark' : 'light'};
        --theme-bg-color: ${t.bg};
        background: ${t.bg} !important;
        background-image: none !important;
        color: ${t.fg} !important;
        font-size: ${s.fontSize}px !important;
        -webkit-text-size-adjust: none;
    }
    body {
        background: transparent !important;
        background-image: none !important;
        color: ${t.fg} !important;
    }
    body *:not(a):not(a *):not(img):not(svg):not(svg *):not(mark) {
        color: ${t.fg} !important;
        background-color: transparent !important;
    }
    a:any-link, a:any-link * { color: ${t.link} !important; text-decoration-thickness: 1px; text-underline-offset: 2px; }
    p, li, blockquote, dd, div {
        line-height: ${s.lineHeight} !important;
    }
    p { text-align: ${s.justify ? 'justify' : 'start'}; }
    ${font ? `
    html, body { font-family: ${font} !important; }
    body *:not(code):not(pre):not(kbd):not(samp):not(tt) { font-family: inherit !important; }
    ` : ''}
    pre { white-space: pre-wrap !important; }

    /* Prevent EPUB images & SVG plates from overflowing or being clipped by columns */
    div, p, figure, section, article, span {
        max-width: 100% !important;
        box-sizing: border-box !important;
    }
    p:has(> img), p:has(> a > img), p:has(> svg), div:has(> svg), figure {
        text-indent: 0 !important;
    }
    figure {
        margin-left: 0 !important;
        margin-right: 0 !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
    }
    img, svg, video {
        max-width: 100% !important;
        box-sizing: border-box !important;
        object-fit: contain !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
    }
    img, svg:has(image) {
        cursor: zoom-in !important;
    }
    ${t.dark ? 'img { filter: brightness(.94) contrast(1.03); }' : ''}
    ::selection { background: ${t.dark ? 'rgba(232,168,124,.35)' : 'rgba(180,71,43,.22)'}; }
    aside[epub|type~="footnote"], aside[epub|type~="endnote"], aside[epub|type~="note"], aside[epub|type~="rearnote"] { display: none; }
    `
}

const NS = '@namespace epub "http://www.idpf.org/2007/ops";'
const XLINK_NS = 'http://www.w3.org/1999/xlink'

function getSvgImageHref(svg) {
    const imgEl = svg.querySelector('image')
    if (!imgEl) return null
    return imgEl.getAttribute('href')
        || imgEl.getAttributeNS(XLINK_NS, 'href')
        || imgEl.getAttribute('xlink:href')
        || null
}

function getSvgViewBox(svg) {
    const vb = svg.getAttribute('viewBox')
    if (vb) {
        const parts = vb.trim().split(/[\s,]+/).map(Number)
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0)
            return { w: parts[2], h: parts[3] }
    }
    const imgEl = svg.querySelector('image')
    if (imgEl) {
        const w = parseFloat(imgEl.getAttribute('width'))
        const h = parseFloat(imgEl.getAttribute('height'))
        if (w > 0 && h > 0) return { w, h }
    }
    const w = parseFloat(svg.getAttribute('width'))
    const h = parseFloat(svg.getAttribute('height'))
    if (w > 0 && h > 0 && !String(svg.getAttribute('width')).includes('%') && !String(svg.getAttribute('height')).includes('%'))
        return { w, h }
    return null
}

export class ReflowViewer extends EventTarget {
    view
    book
    #settings
    #wheelLock = 0
    #onKey
    #docs = new Set()
    #resizeObserver
    #svgBlobUrls = []

    constructor(container, book, { onKey } = {}) {
        super()
        this.book = book
        this.#onKey = onKey
        this.view = document.createElement('foliate-view')
        this.view.className = 'reflow-view'
        container.append(this.view)
        this.#resizeObserver = new ResizeObserver(() => this.#scheduleFixAll())
        this.#resizeObserver.observe(container)
    }

    get toc() { return this.view.book?.toc ?? [] }
    get sectionFractions() { return this.view.getSectionFractions() }

    async init({ cfi, settings }) {
        const { view } = this
        await view.open(this.book)
        view.addEventListener('relocate', e => {
            this.#scheduleFixAll()
            this.dispatchEvent(new CustomEvent('relocate', { detail: e.detail }))
        })
        view.addEventListener('load', e => this.#onLoad(e.detail))
        view.addEventListener('external-link', e => {
            // open external links in a new tab without leaving the app
            e.preventDefault()
            window.open(e.detail.href, '_blank', 'noopener')
        })
        // swallow loading errors of individual resources
        view.book.transformTarget?.addEventListener('data', ({ detail }) => {
            detail.data = Promise.resolve(detail.data).catch(err => {
                console.warn(`Failed to load ${detail.name}`, err)
                return ''
            })
        })
        this.applySettings(settings)
        await view.init({ lastLocation: cfi || null, showTextStart: !cfi })
    }

    applySettings(s) {
        this.#settings = s
        const r = this.view.renderer
        if (!r) return
        if (this.view.isFixedLayout) return
        r.setAttribute('flow', s.flow)
        r.setAttribute('gap', `${s.gap ?? 6}%`)
        r.setAttribute('margin', `${s.flow === 'scrolled' ? 24 : 44}px`)
        r.setAttribute('max-inline-size', `${s.pageWidth}px`)
        r.setAttribute('max-column-count', String(s.columns))
        r.setStyles?.(NS + makeCSS(s))
        this.#scheduleFixAll()
    }

    #scheduleFixAll() {
        if (this.view.isFixedLayout) return
        requestAnimationFrame(() => {
            for (const doc of this.#docs) {
                if (doc.defaultView) this.#fixImages(doc)
                else this.#docs.delete(doc)
            }
        })
    }

    // Ensures every <img> and <svg> inside reflowable chapters fits completely
    // inside its column/viewport without clipping or aspect-ratio distortion.
    #fixImages(doc) {
        if (!doc?.body || this.view.isFixedLayout) return
        const scrolled = this.#settings?.flow === 'scrolled'
        const colH = doc.documentElement.clientHeight || this.view.clientHeight || window.innerHeight - 160
        const maxImgH = Math.max(120, Math.floor(colH - 12))

        // Fix raster <img> elements
        for (const img of doc.body.querySelectorAll('img')) {
            const fixOne = () => {
                if (!img.isConnected) return
                const nw = img.naturalWidth || 0
                const nh = img.naturalHeight || 0
                const inFigure = !!img.closest('figure')
                const hasCaption = inFigure && !!img.closest('figure').querySelector('figcaption')
                const availH = hasCaption ? Math.max(120, maxImgH - 48) : maxImgH

                img.style.setProperty('max-width', '100%', 'important')
                img.style.setProperty('object-fit', 'contain', 'important')
                img.style.setProperty('box-sizing', 'border-box', 'important')

                // Only constrain block/illustration images; leave tiny inline icons (< 48px) alone
                const isIcon = nw > 0 && nh > 0 && nw <= 48 && nh <= 48
                if (isIcon) return

                // If image is wrapped alone in a block or exceeds column height/width, keep natural aspect ratio
                if (scrolled) {
                    img.style.setProperty('max-height', 'none', 'important')
                    img.style.setProperty('height', 'auto', 'important')
                    img.style.setProperty('width', 'auto', 'important')
                } else {
                    img.style.setProperty('max-height', `${availH}px`, 'important')
                    img.style.setProperty('height', 'auto', 'important')
                    img.style.setProperty('width', 'auto', 'important')
                }

                // Prevent parent wrappers with hardcoded pixel/vh heights from clipping or spilling columns
                let parent = img.parentElement
                for (let depth = 0; depth < 3 && parent && parent !== doc.body; depth++, parent = parent.parentElement) {
                    const cs = doc.defaultView?.getComputedStyle(parent)
                    if (!cs) break
                    if (parseFloat(cs.textIndent) > 0) parent.style.setProperty('text-indent', '0', 'important')
                    if (!scrolled) {
                        const ph = parseFloat(cs.height)
                        if (Number.isFinite(ph) && ph > colH + 2) {
                            parent.style.setProperty('height', 'auto', 'important')
                            parent.style.setProperty('max-height', `${colH}px`, 'important')
                        }
                    } else if (parent.style.height && /%|vh|px/.test(parent.style.height)) {
                        parent.style.setProperty('height', 'auto', 'important')
                    }
                }
            }
            if (img.complete) fixOne()
            else img.addEventListener('load', fixOne, { once: true })
        }

        // Fix <svg> illustrations & Calibre-style <svg><image/></svg> full-page covers/plates
        for (const svg of doc.body.querySelectorAll('svg')) {
            const vb = getSvgViewBox(svg)
            const hasEmbeddedImg = !!getSvgImageHref(svg)
            if (!vb && !hasEmbeddedImg) continue
            svg.setAttribute('preserveAspectRatio', 'xMidYMid meet')
            svg.style.setProperty('max-width', '100%', 'important')
            svg.style.setProperty('display', 'block', 'important')
            svg.style.setProperty('margin-left', 'auto', 'important')
            svg.style.setProperty('margin-right', 'auto', 'important')
            if (vb) svg.style.setProperty('aspect-ratio', `${vb.w} / ${vb.h}`, 'important')

            if (scrolled) {
                svg.style.setProperty('max-height', 'none', 'important')
                svg.style.setProperty('width', '100%', 'important')
                svg.style.setProperty('height', 'auto', 'important')
            } else {
                svg.style.setProperty('max-height', `${maxImgH}px`, 'important')
                if (vb) {
                    // Size to fit inside both column width and maxImgH preserving exact aspect ratio
                    const csRoot = doc.defaultView?.getComputedStyle(doc.documentElement)
                    const colW = parseFloat(csRoot?.columnWidth) || svg.parentElement?.clientWidth || this.view.clientWidth || 600
                    const fitScale = Math.min(colW / vb.w, maxImgH / vb.h)
                    svg.style.setProperty('width', `${Math.max(1, Math.floor(vb.w * fitScale))}px`, 'important')
                    svg.style.setProperty('height', `${Math.max(1, Math.floor(vb.h * fitScale))}px`, 'important')
                } else {
                    svg.style.setProperty('width', '100%', 'important')
                    svg.style.setProperty('height', `${maxImgH}px`, 'important')
                }
            }

            let parent = svg.parentElement
            for (let depth = 0; depth < 3 && parent && parent !== doc.body; depth++, parent = parent.parentElement) {
                parent.style.setProperty('height', 'auto', 'important')
                parent.style.setProperty('text-indent', '0', 'important')
            }
        }
    }

    // Collects all viewable images in the current chapter document for lightbox navigation.
    #collectImages(doc) {
        const items = []
        for (const el of doc.body.querySelectorAll('img, svg')) {
            if (el.tagName.toLowerCase() === 'img') {
                const src = el.currentSrc || el.src
                if (!src) continue
                const w = el.naturalWidth || el.clientWidth
                const h = el.naturalHeight || el.clientHeight
                if (w <= 36 && h <= 36) continue // ignore tiny inline icons/bullets
                const caption = el.closest('figure')?.querySelector('figcaption')?.textContent?.trim()
                    || el.alt?.trim() || el.title?.trim() || ''
                items.push({ el, src, alt: caption, width: el.naturalWidth || 0, height: el.naturalHeight || 0 })
            } else {
                const href = getSvgImageHref(el)
                const rect = el.getBoundingClientRect()
                if (!href && rect.width <= 80 && rect.height <= 80) continue
                let src = href
                if (!src) {
                    // Serialize standalone vector SVG diagram to a blob URL for crisp full-screen zoom
                    const clone = el.cloneNode(true)
                    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
                    const blob = new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml;charset=utf-8' })
                    src = URL.createObjectURL(blob)
                    this.#svgBlobUrls.push(src)
                }
                const vb = getSvgViewBox(el)
                const caption = el.closest('figure')?.querySelector('figcaption')?.textContent?.trim()
                    || el.querySelector('title')?.textContent?.trim() || ''
                items.push({ el, src, alt: caption, width: vb?.w || 0, height: vb?.h || 0 })
            }
        }
        return items
    }

    #findClickedMedia(target) {
        const img = target.closest?.('img')
        if (img) {
            const w = img.naturalWidth || img.clientWidth
            const h = img.naturalHeight || img.clientHeight
            if (w > 36 || h > 36) return img
        }
        const svg = target.closest?.('svg')
        if (svg) {
            if (getSvgImageHref(svg)) return svg
            const r = svg.getBoundingClientRect()
            if (r.width > 80 || r.height > 80) return svg
        }
        return null
    }

    #onLoad({ doc }) {
        this.#docs.add(doc)
        doc.addEventListener('keydown', e => this.#onKey?.(e))
        this.#scheduleFixAll()

        const openMedia = media => {
            const items = this.#collectImages(doc)
            const idx = items.findIndex(it => it.el === media)
            if (idx === -1) return false
            this.dispatchEvent(new CustomEvent('open-image', {
                detail: {
                    items: items.map(({ src, alt, width, height }) => ({ src, alt, width, height })),
                    index: idx,
                },
            }))
            return true
        }

        // In fixed-layout books (comics/picture books), double-click opens full zoom lightbox
        // so left/right single taps can still turn pages smoothly.
        doc.addEventListener('dblclick', e => {
            if (!this.view.isFixedLayout) return
            const media = this.#findClickedMedia(e.target)
            if (media && openMedia(media)) {
                e.preventDefault()
                e.stopPropagation()
            }
        })

        // Capture phase: intercept image clicks before foliate's link handler so wrapped images open in lightbox
        doc.addEventListener('click', e => {
            if (this.view.isFixedLayout) return
            const sel = doc.getSelection?.()
            if (sel && !sel.isCollapsed) return
            const media = this.#findClickedMedia(e.target)
            if (!media) return
            const link = e.target.closest?.('a[href]')
            const isNavLink = link && !/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(link.getAttribute('href') || '')
            if (isNavLink) return
            if (openMedia(media)) {
                e.preventDefault()
                e.stopPropagation()
            }
        }, true)

        // Bubble phase tap zones: left third = previous, right third = next, middle = toggle chrome
        doc.addEventListener('click', e => {
            if (e.defaultPrevented || e.target.closest?.('a[href]')) return
            const sel = doc.getSelection?.()
            if (sel && !sel.isCollapsed) return
            const frame = doc.defaultView?.frameElement
            const rect = frame?.getBoundingClientRect()
            const x = (rect?.left ?? 0) + e.clientX
            const w = window.innerWidth
            let zone = 'center'
            if (this.#settings?.flow !== 'scrolled') {
                if (x < w * 0.3) zone = 'left'
                else if (x > w * 0.7) zone = 'right'
            }
            this.dispatchEvent(new CustomEvent('tap', { detail: { zone } }))
        })
        doc.addEventListener('wheel', e => {
            if (this.#settings?.flow === 'scrolled' || e.ctrlKey) return
            const now = Date.now()
            if (now - this.#wheelLock < 350) return
            const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX
            if (Math.abs(d) < 8) return
            this.#wheelLock = now
            d > 0 ? this.view.next() : this.view.prev()
        }, { passive: true })
    }

    next() { return this.view.next() }
    prev() { return this.view.prev() }
    goLeft() { return this.view.goLeft() }
    goRight() { return this.view.goRight() }
    goTo(target) { return this.view.goTo(target) }
    goToFraction(f) { return this.view.goToFraction(f) }

    async * search(query) {
        for await (const result of this.view.search({ query })) yield result
    }
    clearSearch() { this.view.clearSearch() }

    destroy() {
        this.#resizeObserver?.disconnect()
        this.#docs.clear()
        for (const u of this.#svgBlobUrls) URL.revokeObjectURL(u)
        this.#svgBlobUrls = []
        try { this.view.close() } catch { /* ignore */ }
        this.view.remove()
        this.book?.destroy?.()
    }
}
