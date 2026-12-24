import { db, fileId } from './db.js'
import { detectFormat, extractMeta, openDocument, FORMAT_LABEL, ACCEPT } from './formats/index.js'
import { PdfViewer } from './pdf-viewer.js'
import { ReflowViewer } from './reflow-viewer.js'
import { createSampleFile } from './sample-book.js'

const $ = s => document.querySelector(s)
const $$ = s => Array.from(document.querySelectorAll(s))
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/* ================= settings ================= */
const DEFAULTS = {
    theme: 'night', fontSize: 19, font: 'original', lineHeight: 1.8,
    pageWidth: 720, flow: 'paginated', columns: 2, justify: true, pdfMode: 'auto',
}
const settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem('joebookreader:settings') || '{}') }
const saveSettings = () => localStorage.setItem('joebookreader:settings', JSON.stringify(settings))

/* ================= toast ================= */
function toast(msg, type = '') {
    const el = document.createElement('div')
    el.className = `toast ${type}`
    el.textContent = msg
    $('#toast-stack').append(el)
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300) }, type === 'error' ? 4200 : 2600)
}

/* ================= covers ================= */
const PALETTE = ['#6b4b3a', '#3f5568', '#5b6e4f', '#7a3b2e', '#3d5a58', '#2f5d5a', '#8a6a3b', '#5a3d4f', '#36474f', '#7b5a46', '#44603f', '#6a3f3f']
const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) | 0; return Math.abs(h) }
const coverUrls = new Map()
const coverURL = rec => {
    if (!rec.cover) return null
    if (!coverUrls.has(rec.id)) coverUrls.set(rec.id, URL.createObjectURL(rec.cover))
    return coverUrls.get(rec.id)
}
function coverHTML(rec, { badge = true } = {}) {
    const url = coverURL(rec)
    const inner = url
        ? `<img src="${url}" alt="" loading="lazy" decoding="async">`
        : `<div class="gen-cover" style="--gc:${PALETTE[hash(rec.title) % PALETTE.length]}">
             <div class="gc-title">${esc(rec.title)}</div><div class="gc-rule"></div>
             <div class="gc-author">${esc(rec.author || '')}</div>
             <div class="gc-format">${FORMAT_LABEL[rec.format] ?? ''}</div></div>`
    const fmt = badge && url ? `<span class="format-badge">${FORMAT_LABEL[rec.format] ?? ''}</span>` : ''
    return `<div class="cover">${inner}${fmt}</div>`
}

/* ================= bookshelf ================= */
let books = []
let filter = 'all'
let sortBy = localStorage.getItem('joebookreader:sort') || 'recent'
let query = ''

const pct = p => `${Math.round((p || 0) * 100)}%`
const status = b => (b.progress >= 0.995 ? 'done' : b.lastOpened ? 'reading' : 'unread')

async function loadBooks() {
    books = await db.allBooks()
    renderShelf()
}

function renderShelf() {
    const grid = $('#book-grid')
    const has = books.length > 0
    $('#empty-state').hidden = has
    $('#shelf-bar').hidden = !has
    $('#shelf-count').textContent = has ? `共 ${books.length} 本 · 书籍仅保存在本机浏览器中` : '书籍仅保存在本机浏览器中'

    // continue reading
    const recent = books.filter(b => b.lastOpened && b.progress < 0.995).sort((a, b) => b.lastOpened - a.lastOpened)[0]
    const cc = $('#continue-card')
    if (recent && !query) {
        cc.hidden = false
        cc.dataset.id = recent.id
        cc.innerHTML = `${coverHTML(recent, { badge: false })}
          <div class="cc-body">
            <div class="cc-kicker">继续阅读</div>
            <div class="cc-title">${esc(recent.title)}</div>
            <div class="cc-sub">${esc(recent.chapter || recent.author || FORMAT_LABEL[recent.format])}</div>
            <div class="cc-progress"><div class="bar"><i style="width:${pct(recent.progress)}"></i></div><span>${pct(recent.progress)}</span></div>
          </div>
          <button class="btn btn-primary hide-sm" type="button" tabindex="-1">继续</button>`
    } else cc.hidden = true

    let list = books.filter(b => filter === 'all' || status(b) === filter)
    if (query) {
        const q = query.toLowerCase()
        list = list.filter(b => b.title.toLowerCase().includes(q) || (b.author || '').toLowerCase().includes(q))
    }
    const cmp = {
        recent: (a, b) => (b.lastOpened || b.addedAt) - (a.lastOpened || a.addedAt),
        added: (a, b) => b.addedAt - a.addedAt,
        title: (a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN'),
    }[sortBy]
    list.sort(cmp)

    grid.innerHTML = list.map((b, i) => `
      <article class="book-card" data-id="${b.id}" tabindex="0" style="animation-delay:${Math.min(i, 20) * 25}ms" aria-label="${esc(b.title)}">
        <div style="position:relative">
          ${coverHTML(b)}
          ${status(b) === 'done' ? '<span class="done-badge">已读完</span>' : ''}
          <button class="card-menu" data-action="delete" title="从书架移除" type="button">
            <svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
          </button>
        </div>
        <div class="book-info">
          <div class="book-title">${esc(b.title)}</div>
          <div class="book-meta">
            <span class="author">${esc(b.author || FORMAT_LABEL[b.format])}</span>
            <span>${b.lastOpened ? pct(b.progress) : '未读'}</span>
          </div>
          ${b.lastOpened ? `<div class="bar"><i style="width:${pct(b.progress)}"></i></div>` : ''}
        </div>
      </article>`).join('')
    if (has && !list.length) grid.innerHTML = '<div class="no-results">没有找到匹配的书籍</div>'
}

$('#book-grid').addEventListener('click', async e => {
    const card = e.target.closest('.book-card')
    if (!card || card.classList.contains('importing')) return
    const id = card.dataset.id
    if (e.target.closest('[data-action="delete"]')) {
        e.stopPropagation()
        const b = books.find(x => x.id === id)
        if (!confirm(`确定要从书架移除《${b?.title}》吗？`)) return
        await db.deleteBook(id)
        URL.revokeObjectURL(coverUrls.get(id) ?? '')
        coverUrls.delete(id)
        books = books.filter(x => x.id !== id)
        renderShelf()
        toast('已移除')
        return
    }
    navigateToBook(id)
})
$('#book-grid').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.classList.contains('book-card')) navigateToBook(e.target.dataset.id)
})
$('#continue-card').addEventListener('click', e => navigateToBook(e.currentTarget.dataset.id))
$('#shelf-search').addEventListener('input', e => { query = e.target.value.trim(); renderShelf() })
$('#shelf-sort').value = sortBy
$('#shelf-sort').addEventListener('change', e => { sortBy = e.target.value; localStorage.setItem('joebookreader:sort', sortBy); renderShelf() })
$('#shelf-filter').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return
    filter = btn.dataset.filter
    $$('#shelf-filter button').forEach(b => b.classList.toggle('active', b === btn))
    renderShelf()
})

/* ================= import ================= */
const fileInput = $('#file-input')
fileInput.accept = ACCEPT
const pickFiles = () => fileInput.click()
$('#import-btn').addEventListener('click', pickFiles)
$('#empty-import').addEventListener('click', pickFiles)
$('#load-sample-btn').addEventListener('click', () => importFiles([createSampleFile()]))
fileInput.addEventListener('change', () => { importFiles([...fileInput.files]); fileInput.value = '' })

async function importFiles(files) {
    if (!files.length) return
    const grid = $('#book-grid')
    $('#empty-state').hidden = true
    let lastId = null, added = 0
    for (const file of files) {
        const ph = document.createElement('article')
        ph.className = 'book-card importing'
        ph.innerHTML = `<div class="cover"><div class="spinner"></div></div><div class="book-info"><div class="book-title">${esc(file.name)}</div><div class="book-meta"><span class="author">正在导入…</span></div></div>`
        grid.prepend(ph)
        try {
            const format = await detectFormat(file)
            const id = fileId(file)
            if (books.some(b => b.id === id)) { toast(`《${file.name}》已在书架中`); lastId = id; continue }
            const meta = await extractMeta(file, format)
            const rec = {
                id, format, title: meta.title, author: meta.author || '', cover: meta.cover || null,
                fileName: file.name, size: file.size, addedAt: Date.now(), lastOpened: 0,
                progress: 0, location: null, chapter: '', bookmarks: [],
            }
            await db.addBook(rec, file)
            books.push(rec)
            lastId = id; added++
        } catch (err) {
            console.error(err)
            toast(`${file.name}：${err.message || '导入失败'}`, 'error')
        } finally { ph.remove() }
    }
    renderShelf()
    if (added > 1) toast(`已导入 ${added} 本书`)
    if (files.length === 1 && lastId) navigateToBook(lastId)
}

// drag & drop anywhere
let dragDepth = 0
const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files')
window.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $('#drop-overlay').classList.add('show') })
window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault() })
window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; if (--dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').classList.remove('show') } })
window.addEventListener('drop', e => {
    if (!hasFiles(e)) return
    e.preventDefault(); dragDepth = 0
    $('#drop-overlay').classList.remove('show')
    if (reader.viewer) closeReader(true)
    importFiles([...e.dataTransfer.files])
})

/* ================= reader ================= */
const reader = { rec: null, viewer: null, kind: null, fraction: 0, location: null, chapter: '', excerpt: '', token: 0, searchToken: 0 }
const readerView = $('#reader-view')
const stage = $('#reader-stage')

function navigateToBook(id) {
    if (location.hash !== `#/read/${id}`) location.hash = `#/read/${id}`
    else openBook(id)
}

async function route() {
    const m = location.hash.match(/^#\/read\/(\w+)/)
    if (m) { if (reader.rec?.id !== m[1]) await openBook(m[1]) }
    else if (reader.rec) closeReader(false)
}
window.addEventListener('hashchange', route)

function applyTheme() {
    readerView.dataset.theme = settings.theme
    const meta = document.querySelector('meta[name=theme-color]') ?? Object.assign(document.head.appendChild(document.createElement('meta')), { name: 'theme-color' })
    meta.content = readerView.hidden
        ? '#111215'
        : { night: '#16171a', paper: '#fbf8f2', sepia: '#f1e4c8', green: '#dcebd6' }[settings.theme]
}

async function openBook(id) {
    const token = ++reader.token
    if (reader.viewer) teardownViewer()
    const rec = books.find(b => b.id === id) ?? await db.getBook(id)
    if (!rec) { toast('找不到这本书', 'error'); location.hash = ''; return }
    rec.bookmarks ||= []
    reader.rec = rec
    reader.excerpt = ''
    $('#shelf-view').hidden = true
    readerView.hidden = false
    applyTheme()
    readerView.classList.remove('chrome-hidden')
    closePanels()
    $('#reader-loading').classList.remove('gone')
    $('#reader-book-title').textContent = rec.title
    $('#reader-chapter').textContent = ''
    $('#drawer-title').textContent = rec.title
    $('#drawer-author').textContent = rec.author || FORMAT_LABEL[rec.format]
    $('#drawer-cover').innerHTML = coverHTML(rec, { badge: false })
    $('#toc-panel').innerHTML = ''
    $('#search-results').innerHTML = ''
    $('#search-status').textContent = ''
    $('#search-input').value = ''
    setProgressUI(rec.progress || 0, '')
    renderBookmarks()
    syncBookmarkBtn()
    document.title = `${rec.title} · JoeBookReader`

    try {
        const file = await db.getFile(id)
        if (!file) throw new Error('文件已丢失，请重新导入')
        const named = file instanceof File ? file : new File([file], rec.fileName || 'book', { type: file.type })
        const doc = await openDocument(named, rec.format)
        if (token !== reader.token) { doc.pdf?.loadingTask?.destroy?.(); doc.book?.destroy?.(); return }
        reader.kind = doc.kind
        readerView.dataset.kind = doc.kind
        $('#pdf-zoom').hidden = doc.kind !== 'pdf'
        $('#progress-label').title = doc.kind === 'pdf' ? '点击输入页码跳转' : '阅读进度'
        if (doc.kind === 'pdf') await setupPdf(doc.pdf, rec)
        else await setupReflow(doc.book, rec)
        if (token !== reader.token) return
        $('#reader-loading').classList.add('gone')
        db.updateBook(id, { lastOpened: Date.now() })
        rec.lastOpened = Date.now()
    } catch (err) {
        console.error(err)
        if (token !== reader.token) return
        toast(`打开失败：${err.message || err}`, 'error')
        location.hash = ''
    }
}

async function setupReflow(book, rec) {
    const viewer = new ReflowViewer(stage, book, { onKey: onReaderKey })
    reader.viewer = viewer
    viewer.addEventListener('relocate', e => {
        const { fraction, tocItem, cfi, range } = e.detail
        reader.fraction = fraction
        reader.location = cfi
        reader.chapter = tocItem?.label?.trim() || ''
        reader.excerpt = range?.toString?.().replace(/\s+/g, ' ').trim().slice(0, 90) || ''
        setProgressUI(fraction, reader.chapter)
        highlightToc(tocItem?.href)
        syncBookmarkBtn()
        scheduleSave()
    })
    viewer.addEventListener('tap', e => {
        const { zone } = e.detail
        if (closePanels()) return
        if (zone === 'left') viewer.goLeft()
        else if (zone === 'right') viewer.goRight()
        else readerView.classList.toggle('chrome-hidden')
    })
    viewer.addEventListener('open-image', e => {
        closePanels()
        openLightbox(e.detail.items, e.detail.index)
    })
    await viewer.init({ cfi: typeof rec.location === 'string' ? rec.location : null, settings })
    buildToc(viewer.toc, item => viewer.goTo(item.href))
}

async function setupPdf(pdf, rec) {
    const viewer = new PdfViewer(stage, pdf)
    reader.viewer = viewer
    viewer.addEventListener('relocate', e => {
        const { page, total, offset } = e.detail
        const fraction = total > 1 ? (page - 1 + offset) / (total - 1) : 1
        reader.fraction = Math.min(1, fraction)
        reader.location = { page, offset }
        reader.chapter = `第 ${page} 页`
        reader.excerpt = `第 ${page} / ${total} 页`
        setProgressUI(reader.fraction, '', `${page} / ${total}`)
        syncBookmarkBtn()
        scheduleSave()
    })
    viewer.addEventListener('zoom', e => {
        $('#zoom-label').textContent = `${Math.round(e.detail.zoom * 100)}%`
        $$('#pdf-fit-seg button').forEach(b => b.classList.toggle('active', b.dataset.value === e.detail.mode))
    })
    const loc = rec.location && typeof rec.location === 'object' ? rec.location : { page: 1, offset: 0 }
    await viewer.init({ page: loc.page, offset: loc.offset, mode: settings.pdfMode })
    viewer.scrollElement.focus({ preventScroll: true })
    const outline = await viewer.getOutline()
    buildToc(outline, item => viewer.goToDest(item.dest), '该 PDF 没有书签目录')
}

function setProgressUI(fraction, chapter, label) {
    $('#progress-label').textContent = label ?? `${(fraction * 100).toFixed(fraction < 0.1 ? 1 : 0)}%`
    if (chapter !== undefined) $('#reader-chapter').textContent = chapter
}

// Inline page jump when clicking the PDF page counter in the footer
$('#progress-label').addEventListener('click', () => {
    if (reader.kind !== 'pdf' || !reader.viewer) return
    const btn = $('#progress-label')
    const input = document.createElement('input')
    input.type = 'number'; input.min = 1; input.max = reader.viewer.total
    input.value = reader.viewer.page; input.className = 'page-jump-input'
    input.setAttribute('aria-label', '跳转到页码')
    btn.hidden = true
    btn.after(input)
    input.focus(); input.select()
    const finish = commit => {
        if (!input.isConnected) return
        if (commit) {
            const p = parseInt(input.value, 10)
            if (Number.isFinite(p)) reader.viewer.goToPage(p)
        }
        input.remove()
        btn.hidden = false
    }
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true) }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    })
    input.addEventListener('blur', () => finish(true))
})

/* ---- bookmarks ---- */
function findCurrentBookmark() {
    const list = reader.rec?.bookmarks
    if (!list?.length || !reader.location) return -1
    if (reader.kind === 'pdf') return list.findIndex(b => b.location?.page === reader.location.page)
    return list.findIndex(b => b.location === reader.location || Math.abs((b.fraction ?? -1) - reader.fraction) < 0.004)
}

function syncBookmarkBtn() {
    const on = findCurrentBookmark() !== -1
    const btn = $('#bookmark-btn')
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
}

function toggleBookmark() {
    const { rec } = reader
    if (!rec || !reader.location) return
    rec.bookmarks ||= []
    const idx = findCurrentBookmark()
    if (idx !== -1) {
        rec.bookmarks.splice(idx, 1)
        toast('已取消书签')
    } else {
        rec.bookmarks.unshift({
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            location: reader.location,
            fraction: reader.fraction,
            chapter: reader.chapter || '正文',
            excerpt: reader.excerpt || `${pct(reader.fraction)}`,
            createdAt: Date.now(),
        })
        toast('已添加书签')
    }
    db.updateBook(rec.id, { bookmarks: rec.bookmarks }).catch(console.error)
    syncBookmarkBtn()
    renderBookmarks()
}

function renderBookmarks() {
    const panel = $('#bookmarks-panel')
    const list = reader.rec?.bookmarks ?? []
    if (!list.length) {
        panel.innerHTML = '<div class="toc-empty">暂无书签，点击顶部书签图标或按 B 键添加</div>'
        return
    }
    const ul = document.createElement('ul')
    ul.className = 'bm-list'
    for (const bm of list) {
        const li = document.createElement('li')
        li.className = 'bm-item'
        const jump = document.createElement('button')
        jump.type = 'button'; jump.className = 'bm-jump'
        jump.innerHTML = `<div class="bm-head"><span>${esc(bm.chapter)}</span><span class="bm-pct">${pct(bm.fraction)}</span></div>`
            + (bm.excerpt && bm.excerpt !== bm.chapter ? `<div class="bm-excerpt">${esc(bm.excerpt)}</div>` : '')
        jump.addEventListener('click', () => {
            if (reader.kind === 'pdf') reader.viewer?.goToPage(bm.location.page, bm.location.offset || 0)
            else reader.viewer?.goTo(bm.location)
            closePanels()
        })
        const del = document.createElement('button')
        del.type = 'button'; del.className = 'bm-del'; del.title = '删除书签'
        del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>'
        del.addEventListener('click', () => {
            reader.rec.bookmarks = reader.rec.bookmarks.filter(x => x.id !== bm.id)
            db.updateBook(reader.rec.id, { bookmarks: reader.rec.bookmarks }).catch(console.error)
            syncBookmarkBtn()
            renderBookmarks()
        })
        li.append(jump, del)
        ul.append(li)
    }
    panel.innerHTML = ''
    panel.append(ul)
}
$('#bookmark-btn').addEventListener('click', toggleBookmark)

/* ---- save progress ---- */
let saveTimer = 0
function scheduleSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveProgress, 700)
}
function saveProgress() {
    const { rec } = reader
    if (!rec) return
    const patch = { progress: reader.fraction, location: reader.location, chapter: reader.chapter, lastOpened: Date.now() }
    Object.assign(rec, patch)
    db.updateBook(rec.id, patch).catch(console.error)
}
window.addEventListener('pagehide', saveProgress)
document.addEventListener('visibilitychange', () => { if (document.hidden) saveProgress() })

function teardownViewer() {
    clearTimeout(saveTimer)
    reader.searchToken++
    closeLightbox()
    try { reader.viewer?.destroy() } catch (e) { console.warn(e) }
    reader.viewer = null
    reader.kind = null
}

function closeReader(updateHash = true) {
    saveProgress()
    reader.token++
    teardownViewer()
    reader.rec = null
    readerView.hidden = true
    $('#shelf-view').hidden = false
    applyTheme()
    document.title = 'JoeBookReader · 本地电子书阅读器'
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    if (updateHash && location.hash) history.pushState(null, '', location.pathname + location.search)
    renderShelf()
}

$('#back-btn').addEventListener('click', () => closeReader(true))
$('#prev-btn').addEventListener('click', () => reader.kind === 'pdf' ? reader.viewer.prevPage() : reader.viewer?.goLeft())
$('#next-btn').addEventListener('click', () => reader.kind === 'pdf' ? reader.viewer.nextPage() : reader.viewer?.goRight())
$('#fullscreen-btn').addEventListener('click', toggleFullscreen)
function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.().catch(() => {})
}

/* ---- PDF zoom ---- */
$('#zoom-in').addEventListener('click', () => reader.viewer?.zoomIn?.())
$('#zoom-out').addEventListener('click', () => reader.viewer?.zoomOut?.())
$('#zoom-label').addEventListener('click', () => {
    const v = reader.viewer; if (!v?.setZoom) return
    const next = v.mode === 'auto' ? 'page-width' : v.mode === 'page-width' ? 'page-fit' : 'auto'
    v.setZoom(next); settings.pdfMode = next; saveSettings()
})

/* ================= drawer: TOC + bookmarks + search ================= */
const drawer = $('#drawer'), scrim = $('#scrim')
function openDrawer(tab = 'toc') {
    $('#settings-panel').hidden = true
    drawer.classList.add('open'); scrim.classList.add('show')
    setTab(tab)
    if (tab === 'search') setTimeout(() => $('#search-input').focus(), 250)
    else if (tab === 'toc') $('#toc-panel .current')?.scrollIntoView({ block: 'center' })
}
function closePanels() {
    const wasOpen = drawer.classList.contains('open') || !$('#settings-panel').hidden
    drawer.classList.remove('open'); scrim.classList.remove('show')
    $('#settings-panel').hidden = true
    return wasOpen
}
function setTab(tab) {
    $$('.drawer-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab))
    $('#toc-panel').hidden = tab !== 'toc'
    $('#bookmarks-panel').hidden = tab !== 'bookmarks'
    $('#search-panel').hidden = tab !== 'search'
}
$('#toc-btn').addEventListener('click', () => drawer.classList.contains('open') ? closePanels() : openDrawer('toc'))
$('#search-btn').addEventListener('click', () => openDrawer('search'))
$('.drawer-tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setTab(b.dataset.tab); if (b.dataset.tab === 'search') $('#search-input').focus() } })
scrim.addEventListener('click', closePanels)

const CHEVRON = '<svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>'
let tocItems = []
function buildToc(toc, onSelect, emptyText = '这本书没有目录') {
    const panel = $('#toc-panel')
    tocItems = []
    if (!toc?.length) { panel.innerHTML = `<div class="toc-empty">${emptyText}</div>`; return }
    const make = (items, depth) => {
        const ul = document.createElement('ul')
        for (const item of items) {
            const li = document.createElement('li')
            const row = document.createElement('div')
            row.className = 'toc-row'
            const hasKids = item.subitems?.length > 0
            if (hasKids) {
                const tw = document.createElement('button')
                tw.className = 'toc-twisty'; tw.type = 'button'; tw.innerHTML = CHEVRON
                tw.setAttribute('aria-label', '展开/折叠')
                tw.addEventListener('click', () => li.classList.toggle('collapsed'))
                row.append(tw)
            } else if (depth > 0 || toc.some(t => t.subitems?.length)) {
                row.append(Object.assign(document.createElement('span'), { className: 'toc-spacer' }))
            }
            const btn = document.createElement('button')
            btn.className = 'toc-item'; btn.type = 'button'
            btn.innerHTML = `<span class="toc-label">${esc(item.label?.trim() || '（无标题）')}</span>`
            if (item.href != null) btn.dataset.href = item.href
            btn.addEventListener('click', () => { onSelect(item); closePanels() })
            row.append(btn)
            li.append(row)
            if (hasKids) {
                if (depth >= 1) li.classList.add('collapsed')
                li.append(make(item.subitems, depth + 1))
            }
            ul.append(li)
            tocItems.push(btn)
        }
        return ul
    }
    panel.innerHTML = ''
    panel.append(make(toc, 0))
}
function highlightToc(href) {
    if (href == null) return
    let found = null
    for (const b of tocItems) {
        const on = b.dataset.href === String(href)
        b.classList.toggle('current', on)
        if (on) found = b
    }
    for (let li = found?.closest('li'); li; li = li.parentElement?.closest('li')) li.classList.remove('collapsed')
}

$('#search-form').addEventListener('submit', async e => {
    e.preventDefault()
    const q = $('#search-input').value.trim()
    if (!q || !reader.viewer) return
    const token = ++reader.searchToken
    const list = $('#search-results'), statusEl = $('#search-status')
    list.innerHTML = ''
    let count = 0
    statusEl.textContent = '正在搜索…'
    const addItem = (html, onClick) => {
        const li = document.createElement('li')
        const b = document.createElement('button'); b.type = 'button'; b.innerHTML = html
        b.addEventListener('click', () => { onClick(); closePanels() })
        li.append(b); list.append(li)
    }
    const excerpt = (pre, match, post) => `${esc(pre)}<mark>${esc(match)}</mark>${esc(post)}`
    try {
        if (reader.kind === 'pdf') {
            const v = reader.viewer
            await v.search(q, r => {
                if (token !== reader.searchToken) return
                if (r.progress != null) { statusEl.textContent = `正在搜索… ${Math.round(r.progress * 100)}% · 找到 ${count} 处`; return }
                count++
                addItem(`<span class="sr-page">第 ${r.page} 页</span>${excerpt('…' + r.pre, r.match, r.post + '…')}`, () => v.goToPage(r.page))
            }, { get aborted() { return token !== reader.searchToken } })
        } else {
            const v = reader.viewer
            for await (const r of v.search(q)) {
                if (token !== reader.searchToken) return
                if (r === 'done') break
                if (r.progress != null) { statusEl.textContent = `正在搜索… ${Math.round(r.progress * 100)}% · 找到 ${count} 处`; continue }
                if (r.subitems) {
                    const g = document.createElement('li'); g.className = 'sr-group'; g.textContent = r.label || ''
                    list.append(g)
                    for (const s of r.subitems) {
                        count++
                        const { pre = '', match = '', post = '' } = s.excerpt ?? {}
                        addItem(excerpt('…' + pre, match, post + '…'), () => v.goTo(s.cfi))
                    }
                }
            }
        }
        if (token === reader.searchToken) statusEl.textContent = count ? `共找到 ${count} 处结果` : '没有找到匹配内容'
    } catch (err) {
        console.error(err)
        statusEl.textContent = '搜索失败'
    }
})

/* ================= settings panel ================= */
const panel = $('#settings-panel')
$('#settings-btn').addEventListener('click', e => {
    e.stopPropagation()
    const show = panel.hidden
    closePanels()
    panel.hidden = !show
    if (show) syncSettingsUI()
})
document.addEventListener('pointerdown', e => {
    if (!panel.hidden && !panel.contains(e.target) && !e.target.closest('#settings-btn')) panel.hidden = true
})

function syncSettingsUI() {
    $$('#theme-swatches button').forEach(b => b.classList.toggle('active', b.dataset.theme === settings.theme))
    $('#font-size-val').textContent = settings.fontSize
    $$('#font-seg button').forEach(b => b.classList.toggle('active', b.dataset.value === settings.font))
    $$('#flow-seg button').forEach(b => b.classList.toggle('active', b.dataset.value === settings.flow))
    $$('#col-seg button').forEach(b => b.classList.toggle('active', Number(b.dataset.value) === settings.columns))
    $$('#pdf-fit-seg button').forEach(b => b.classList.toggle('active', b.dataset.value === (reader.viewer?.mode ?? settings.pdfMode)))
    $('#line-height').value = settings.lineHeight
    $('#line-height-val').textContent = Number(settings.lineHeight).toFixed(1)
    $('#page-width').value = settings.pageWidth
    $('#page-width-val').textContent = settings.pageWidth
    $('#col-seg').closest('.set-row').style.opacity = settings.flow === 'scrolled' ? .45 : 1
}

let applyTimer = 0
function update(patch, immediate = true) {
    Object.assign(settings, patch)
    saveSettings()
    syncSettingsUI()
    applyTheme()
    clearTimeout(applyTimer)
    const run = () => { if (reader.kind === 'reflow') reader.viewer.applySettings(settings) }
    immediate ? run() : (applyTimer = setTimeout(run, 120))
}
$('#theme-swatches').addEventListener('click', e => { const b = e.target.closest('button'); if (b) update({ theme: b.dataset.theme }) })
$('#font-dec').addEventListener('click', () => update({ fontSize: Math.max(12, settings.fontSize - 1) }))
$('#font-inc').addEventListener('click', () => update({ fontSize: Math.min(36, settings.fontSize + 1) }))
$('#font-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) update({ font: b.dataset.value }) })
$('#flow-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) update({ flow: b.dataset.value }) })
$('#col-seg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) update({ columns: Number(b.dataset.value) }) })
$('#line-height').addEventListener('input', e => update({ lineHeight: Number(e.target.value) }, false))
$('#page-width').addEventListener('input', e => update({ pageWidth: Number(e.target.value) }, false))
$('#pdf-fit-seg').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return
    settings.pdfMode = b.dataset.value; saveSettings()
    reader.viewer?.setZoom?.(b.dataset.value)
    syncSettingsUI()
})

/* ================= image lightbox ================= */
const lbEl = $('#image-lightbox')
const lbStage = $('#lb-stage')
const lbImg = $('#lb-img')
const lb = { items: [], index: 0, scale: 1, fitScale: 1, rot: 0, tx: 0, ty: 0, nw: 0, nh: 0 }

function renderLightboxTransform() {
    lbImg.style.transform = `translate3d(${lb.tx}px, ${lb.ty}px, 0) translate(-50%, -50%) scale(${lb.scale}) rotate(${lb.rot}deg)`
    const dims = lb.nw && lb.nh ? `${lb.nw} × ${lb.nh} · ` : ''
    $('#lb-info').textContent = `${dims}${Math.round(lb.scale * 100)}%`
}

function fitLightbox() {
    const sw = Math.max(120, lbStage.clientWidth - 48)
    const sh = Math.max(120, lbStage.clientHeight - 48)
    const nw = lb.nw || lbImg.naturalWidth || 1
    const nh = lb.nh || lbImg.naturalHeight || 1
    const swapped = (lb.rot % 180) !== 0
    const effW = swapped ? nh : nw
    const effH = swapped ? nw : nh
    lb.fitScale = Math.min(sw / effW, sh / effH, 1)
    lb.scale = lb.fitScale
    lb.tx = 0
    lb.ty = 0
    renderLightboxTransform()
}

function setLightboxScale(next) {
    lb.scale = Math.max(0.1, Math.min(8, next))
    if (lb.scale <= lb.fitScale + 0.001) { lb.tx = 0; lb.ty = 0 }
    renderLightboxTransform()
}

function showLightboxItem(idx) {
    if (!lb.items.length) return
    lb.index = (idx + lb.items.length) % lb.items.length
    const item = lb.items[lb.index]
    lb.rot = 0; lb.tx = 0; lb.ty = 0
    lb.nw = item.width || 0; lb.nh = item.height || 0
    const multi = lb.items.length > 1
    $('#lb-prev').hidden = !multi
    $('#lb-next').hidden = !multi
    $('#lb-counter').hidden = !multi
    if (multi) $('#lb-counter').textContent = `${lb.index + 1} / ${lb.items.length}`
    const cap = $('#lb-caption')
    cap.textContent = item.alt || ''
    cap.hidden = !item.alt
    const dl = $('#lb-download')
    dl.href = item.src
    dl.download = `JoeBookReader-image-${lb.index + 1}`

    lbImg.onload = () => {
        lb.nw = lbImg.naturalWidth || item.width || 0
        lb.nh = lbImg.naturalHeight || item.height || 0
        fitLightbox()
    }
    lbImg.src = item.src
    lbImg.alt = item.alt || ''
    if (lbImg.complete && lbImg.naturalWidth) lbImg.onload()
}

function openLightbox(items, index = 0) {
    if (!items?.length) return
    lb.items = items
    lbEl.hidden = false
    showLightboxItem(index)
}

function closeLightbox() {
    if (lbEl.hidden) return
    lbEl.hidden = true
    lbImg.removeAttribute('src')
    lb.items = []
}

$('#lb-close').addEventListener('click', closeLightbox)
$('#lb-zoom-in').addEventListener('click', () => setLightboxScale(lb.scale * 1.25))
$('#lb-zoom-out').addEventListener('click', () => setLightboxScale(lb.scale / 1.25))
$('#lb-fit').addEventListener('click', fitLightbox)
$('#lb-actual').addEventListener('click', () => { lb.tx = 0; lb.ty = 0; setLightboxScale(1) })
$('#lb-rotate').addEventListener('click', () => { lb.rot = (lb.rot + 90) % 360; fitLightbox() })
$('#lb-prev').addEventListener('click', () => showLightboxItem(lb.index - 1))
$('#lb-next').addEventListener('click', () => showLightboxItem(lb.index + 1))

lbStage.addEventListener('wheel', e => {
    if (lbEl.hidden) return
    e.preventDefault()
    setLightboxScale(lb.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15))
}, { passive: false })

lbStage.addEventListener('dblclick', e => {
    e.preventDefault()
    const nearFit = Math.abs(lb.scale - lb.fitScale) < 0.05
    if (nearFit) {
        lb.tx = 0; lb.ty = 0
        setLightboxScale(lb.fitScale < 0.95 ? 1 : 2)
    } else {
        fitLightbox()
    }
})

let lbDrag = null
lbStage.addEventListener('pointerdown', e => {
    if (e.button !== 0) return
    lbDrag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, tx: lb.tx, ty: lb.ty, moved: false, onImg: e.target === lbImg }
    lbStage.setPointerCapture(e.pointerId)
    lbStage.classList.add('dragging')
})
lbStage.addEventListener('pointermove', e => {
    if (!lbDrag || e.pointerId !== lbDrag.id) return
    const dx = e.clientX - lbDrag.sx
    const dy = e.clientY - lbDrag.sy
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) lbDrag.moved = true
    if (lbDrag.moved) {
        lb.tx = lbDrag.tx + dx
        lb.ty = lbDrag.ty + dy
        renderLightboxTransform()
    }
})
const endLbDrag = e => {
    if (!lbDrag || e.pointerId !== lbDrag.id) return
    const wasClickBackdrop = !lbDrag.moved && !lbDrag.onImg
    lbDrag = null
    lbStage.classList.remove('dragging')
    if (wasClickBackdrop) closeLightbox()
}
lbStage.addEventListener('pointerup', endLbDrag)
lbStage.addEventListener('pointercancel', endLbDrag)
window.addEventListener('resize', () => { if (!lbEl.hidden) fitLightbox() })

/* ================= keyboard ================= */
function onReaderKey(e) {
    if (!lbEl.hidden) {
        const k = e.key
        if (k === 'Escape') { e.preventDefault(); closeLightbox() }
        else if (k === '+' || k === '=') { e.preventDefault(); setLightboxScale(lb.scale * 1.25) }
        else if (k === '-') { e.preventDefault(); setLightboxScale(lb.scale / 1.25) }
        else if (k === '0') { e.preventDefault(); fitLightbox() }
        else if (k === '1') { e.preventDefault(); lb.tx = 0; lb.ty = 0; setLightboxScale(1) }
        else if (k === 'r' || k === 'R') { e.preventDefault(); lb.rot = (lb.rot + 90) % 360; fitLightbox() }
        else if (k === 'ArrowLeft' && lb.items.length > 1) { e.preventDefault(); showLightboxItem(lb.index - 1) }
        else if (k === 'ArrowRight' && lb.items.length > 1) { e.preventDefault(); showLightboxItem(lb.index + 1) }
        return
    }
    if (!reader.viewer || readerView.hidden) return
    const t = e.target
    if (t?.closest?.('input, textarea, select, [contenteditable=true]')) return
    const k = e.key
    if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === 'f') { e.preventDefault(); openDrawer('search'); return }
    if (e.ctrlKey || e.metaKey || e.altKey) {
        if (reader.kind === 'pdf' && (k === '=' || k === '+')) { e.preventDefault(); reader.viewer.zoomIn() }
        if (reader.kind === 'pdf' && k === '-') { e.preventDefault(); reader.viewer.zoomOut() }
        return
    }
    if (k === 'Escape') {
        if (closePanels()) return
        if (document.fullscreenElement) return
        closeReader(true); return
    }
    if (k === 'f' || k === 'F') { toggleFullscreen(); return }
    if (k === 't' || k === 'T') { openDrawer('toc'); return }
    if (k === 'b' || k === 'B') { toggleBookmark(); return }
    const v = reader.viewer
    if (reader.kind === 'pdf') {
        if (k === 'ArrowLeft') { e.preventDefault(); v.prevPage() }
        else if (k === 'ArrowRight') { e.preventDefault(); v.nextPage() }
        else if (k === 'PageDown' || (k === ' ' && !e.shiftKey)) { e.preventDefault(); v.scrollPage(1) }
        else if (k === 'PageUp' || (k === ' ' && e.shiftKey)) { e.preventDefault(); v.scrollPage(-1) }
        else if (k === 'Home') { e.preventDefault(); v.goToPage(1) }
        else if (k === 'End') { e.preventDefault(); v.goToPage(v.total) }
        else if (k === '+' || k === '=') v.zoomIn()
        else if (k === '-') v.zoomOut()
        return
    }
    const paginated = settings.flow !== 'scrolled'
    if (k === 'ArrowLeft') { e.preventDefault(); v.goLeft() }
    else if (k === 'ArrowRight') { e.preventDefault(); v.goRight() }
    else if (paginated && (k === 'ArrowDown' || k === 'PageDown' || (k === ' ' && !e.shiftKey))) { e.preventDefault(); v.next() }
    else if (paginated && (k === 'ArrowUp' || k === 'PageUp' || (k === ' ' && e.shiftKey))) { e.preventDefault(); v.prev() }
}
document.addEventListener('keydown', onReaderKey)

/* ================= boot ================= */
applyTheme()
await loadBooks()
route()

if ('storage' in navigator && navigator.storage.persist) navigator.storage.persist().catch(() => {})
