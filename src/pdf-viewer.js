import { pdfjsLib } from './formats/index.js'

const CSS_UNITS = 96 / 72
const MIN_ZOOM = 0.25, MAX_ZOOM = 5
const PAD = 24

// Continuous-scroll PDF viewer with lazy page rendering, text selection layer,
// zoom modes and outline navigation.
export class PdfViewer extends EventTarget {
    #pdf; #root; #scroll; #pagesEl
    #pages = []           // { el, canvasWrap, w, h, rendered, task, textLayer }
    #base = { w: 612, h: 792 }
    #mode = 'auto'        // 'auto' | 'page-width' | 'page-fit' | number
    #scale = 1            // css zoom (1 = 100%)
    #io; #ro
    #current = 0
    #scrollRaf = 0
    #destroyed = false

    constructor(container, pdf) {
        super()
        this.#pdf = pdf
        this.#root = container
        this.#scroll = document.createElement('div')
        this.#scroll.className = 'pdf-scroll'
        this.#scroll.tabIndex = 0
        this.#pagesEl = document.createElement('div')
        this.#pagesEl.className = 'pdf-pages'
        this.#scroll.append(this.#pagesEl)
        container.append(this.#scroll)
    }

    get total() { return this.#pdf.numPages }
    get page() { return this.#current + 1 }
    get zoom() { return this.#scale }
    get mode() { return this.#mode }
    get scrollElement() { return this.#scroll }

    async init({ page = 1, mode = 'auto', offset = 0 } = {}) {
        const first = await this.#pdf.getPage(1)
        const vp = first.getViewport({ scale: 1 })
        this.#base = { w: vp.width, h: vp.height }
        for (let i = 0; i < this.total; i++) {
            const el = document.createElement('div')
            el.className = 'pdf-page'
            el.dataset.index = i
            el.dataset.label = i + 1
            this.#pagesEl.append(el)
            this.#pages.push({ el, w: vp.width, h: vp.height, rendered: false })
        }
        this.#mode = mode
        this.#applyScale()

        this.#io = new IntersectionObserver(entries => {
            for (const e of entries) {
                const i = Number(e.target.dataset.index)
                if (e.isIntersecting) this.#renderPage(i)
                else this.#releasePage(i)
            }
        }, { root: this.#scroll, rootMargin: '120% 0px' })
        this.#pages.forEach(p => this.#io.observe(p.el))

        this.#ro = new ResizeObserver(() => {
            if (typeof this.#mode !== 'number') this.#rescale(this.#mode)
        })
        this.#ro.observe(this.#scroll)

        this.#scroll.addEventListener('scroll', () => {
            cancelAnimationFrame(this.#scrollRaf)
            this.#scrollRaf = requestAnimationFrame(() => this.#updateCurrent())
        }, { passive: true })

        this.#scroll.addEventListener('wheel', e => {
            if (!e.ctrlKey && !e.metaKey) return
            e.preventDefault()
            this.setZoom(this.#scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
        }, { passive: false })

        this.goToPage(page, offset)
        this.#updateCurrent(true)
    }

    #fitScale(mode) {
        const cw = Math.max(200, this.#scroll.clientWidth - PAD * 2)
        const ch = Math.max(200, this.#scroll.clientHeight - PAD * 2)
        const pw = this.#base.w * CSS_UNITS, ph = this.#base.h * CSS_UNITS
        const widthScale = cw / pw
        if (mode === 'page-width') return widthScale
        if (mode === 'page-fit') return Math.min(widthScale, ch / ph)
        return Math.min(widthScale, 1.5) // auto
    }

    #applyScale() {
        this.#scale = typeof this.#mode === 'number' ? this.#mode : this.#fitScale(this.#mode)
        const s = this.#scale * CSS_UNITS
        for (const p of this.#pages) {
            p.el.style.width = `${Math.floor(p.w * s)}px`
            p.el.style.height = `${Math.floor(p.h * s)}px`
        }
        this.dispatchEvent(new CustomEvent('zoom', { detail: { zoom: this.#scale, mode: this.#mode } }))
    }

    #rescale(mode) {
        const { index, offset } = this.#position()
        const prev = this.#scale
        this.#mode = mode
        const next = typeof mode === 'number' ? mode : this.#fitScale(mode)
        if (Math.abs(next - prev) < 0.001 && this.#pages.every(p => p.rendered === false || p.scale === next)) {
            this.dispatchEvent(new CustomEvent('zoom', { detail: { zoom: this.#scale, mode: this.#mode } }))
            return
        }
        this.#applyScale()
        for (let i = 0; i < this.#pages.length; i++) if (this.#pages[i].rendered) {
            this.#releasePage(i)
            this.#renderPage(i)
        }
        this.goToPage(index + 1, offset)
    }

    setZoom(value) {
        if (typeof value === 'number') value = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))
        this.#rescale(value)
    }
    zoomIn() { this.setZoom(Math.round((this.#scale * 1.15) * 100) / 100) }
    zoomOut() { this.setZoom(Math.round((this.#scale / 1.15) * 100) / 100) }

    async #renderPage(i) {
        const p = this.#pages[i]
        if (!p || p.rendered || this.#destroyed) return
        p.rendered = true
        const scale = this.#scale
        p.scale = scale
        try {
            const page = await this.#pdf.getPage(i + 1)
            if (!p.rendered || p.scale !== scale) return
            const base = page.getViewport({ scale: 1 })
            if (Math.abs(base.width - p.w) > 0.5 || Math.abs(base.height - p.h) > 0.5) {
                // mixed page sizes: correct placeholder
                p.w = base.width; p.h = base.height
                p.el.style.width = `${Math.floor(p.w * scale * CSS_UNITS)}px`
                p.el.style.height = `${Math.floor(p.h * scale * CSS_UNITS)}px`
            }
            const viewport = page.getViewport({ scale: scale * CSS_UNITS })
            const dpr = Math.min(window.devicePixelRatio || 1, 3)
            const canvas = document.createElement('canvas')
            canvas.width = Math.floor(viewport.width * dpr)
            canvas.height = Math.floor(viewport.height * dpr)
            canvas.style.width = `${Math.floor(viewport.width)}px`
            canvas.style.height = `${Math.floor(viewport.height)}px`
            const task = page.render({
                canvas,
                canvasContext: canvas.getContext('2d'),
                viewport,
                transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
            })
            p.task = task
            await task.promise
            if (!p.rendered || p.scale !== scale) return
            p.el.querySelector('canvas')?.remove()
            p.el.querySelector('.textLayer')?.remove()
            p.el.prepend(canvas)
            p.el.classList.add('loaded')

            const textDiv = document.createElement('div')
            textDiv.className = 'textLayer'
            p.el.style.setProperty('--total-scale-factor', viewport.scale)
            p.el.append(textDiv)
            p.textLayer = new pdfjsLib.TextLayer({
                textContentSource: page.streamTextContent(),
                container: textDiv, viewport,
            })
            await p.textLayer.render().catch(() => {})
        } catch (e) {
            if (e?.name !== 'RenderingCancelledException') console.warn('render failed', i + 1, e)
            if (p.scale === scale) p.rendered = false
        }
    }

    #releasePage(i) {
        const p = this.#pages[i]
        if (!p || !p.rendered) return
        p.rendered = false
        p.task?.cancel?.()
        p.textLayer?.cancel?.()
        p.task = p.textLayer = null
        p.el.querySelector('canvas')?.remove()
        p.el.querySelector('.textLayer')?.remove()
        p.el.classList.remove('loaded')
    }

    #position() {
        const top = this.#scroll.scrollTop
        const p = this.#pages[this.#current]
        if (!p) return { index: 0, offset: 0 }
        const offset = (top - p.el.offsetTop + PAD / 2) / Math.max(1, p.el.offsetHeight)
        return { index: this.#current, offset: Math.max(0, Math.min(1, offset)) }
    }

    #updateCurrent(force) {
        const probe = this.#scroll.scrollTop + this.#scroll.clientHeight * 0.35
        let lo = 0, hi = this.#pages.length - 1
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1
            if (this.#pages[mid].el.offsetTop <= probe) lo = mid
            else hi = mid - 1
        }
        if (lo !== this.#current || force) {
            this.#current = lo
        }
        const maxScroll = this.#scroll.scrollHeight - this.#scroll.clientHeight
        const fraction = maxScroll > 0 ? this.#scroll.scrollTop / maxScroll : 1
        const { offset } = this.#position()
        this.dispatchEvent(new CustomEvent('relocate', {
            detail: { page: lo + 1, total: this.total, fraction, offset },
        }))
    }

    goToPage(n, offset = 0) {
        const i = Math.max(0, Math.min(this.total - 1, Math.round(n) - 1))
        const el = this.#pages[i].el
        this.#scroll.scrollTop = el.offsetTop - PAD / 2 + offset * el.offsetHeight
        this.#current = i
        this.#updateCurrent(true)
    }
    goToFraction(f) {
        const max = this.#scroll.scrollHeight - this.#scroll.clientHeight
        this.#scroll.scrollTop = f * max
    }
    nextPage() { this.goToPage(this.page + 1) }
    prevPage() {
        // if we're midway through a page, go back to its top first
        const { offset } = this.#position()
        this.goToPage(offset > 0.05 ? this.page : this.page - 1)
    }
    scrollPage(dir) {
        this.#scroll.scrollBy({ top: dir * this.#scroll.clientHeight * 0.9, behavior: 'smooth' })
    }

    async getOutline() {
        const outline = await this.#pdf.getOutline().catch(() => null)
        if (!outline?.length) {
            return []
        }
        const map = items => items.map(it => ({
            label: it.title, dest: it.dest,
            subitems: it.items?.length ? map(it.items) : null,
        }))
        return map(outline)
    }

    async goToDest(dest) {
        try {
            const explicit = typeof dest === 'string' ? await this.#pdf.getDestination(dest) : dest
            if (!Array.isArray(explicit)) return
            const ref = explicit[0]
            const index = typeof ref === 'number' ? ref : await this.#pdf.getPageIndex(ref)
            let offset = 0
            if (explicit[1]?.name === 'XYZ' && typeof explicit[3] === 'number') {
                const p = this.#pages[index]
                offset = Math.max(0, Math.min(1, 1 - explicit[3] / p.h))
            }
            this.goToPage(index + 1, offset)
        } catch (e) { console.warn('bad destination', e) }
    }

    async search(query, onResult, signal) {
        const q = query.toLowerCase()
        for (let i = 0; i < this.total; i++) {
            if (signal?.aborted || this.#destroyed) return
            const page = await this.#pdf.getPage(i + 1)
            const tc = await page.getTextContent()
            const text = tc.items.map(it => it.str + (it.hasEOL ? '\n' : '')).join('')
            const lower = text.toLowerCase()
            let from = 0, idx, hits = 0
            while ((idx = lower.indexOf(q, from)) !== -1 && hits < 20) {
                onResult({
                    page: i + 1,
                    pre: text.slice(Math.max(0, idx - 30), idx).replace(/\s+/g, ' '),
                    match: text.slice(idx, idx + query.length),
                    post: text.slice(idx + query.length, idx + query.length + 40).replace(/\s+/g, ' '),
                })
                from = idx + q.length; hits++
            }
            onResult({ progress: (i + 1) / this.total })
        }
    }

    destroy() {
        this.#destroyed = true
        this.#io?.disconnect()
        this.#ro?.disconnect()
        this.#pages.forEach((_, i) => this.#releasePage(i))
        this.#scroll.remove()
        this.#pdf.loadingTask?.destroy?.()
    }
}
