// Minimal promise-based IndexedDB wrapper for the bookshelf.
// Store `books`: metadata records. Store `files`: the original file blobs.
const DB_NAME = 'joebookreader'
const DB_VERSION = 1

let dbPromise
const open = () => dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('books')) db.createObjectStore('books', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
})

const tx = async (stores, mode, fn) => {
    const db = await open()
    return new Promise((resolve, reject) => {
        const t = db.transaction(stores, mode)
        let result
        Promise.resolve(fn(t)).then(r => { result = r })
        t.oncomplete = () => resolve(result)
        t.onerror = () => reject(t.error)
        t.onabort = () => reject(t.error)
    })
}

const req2promise = req => new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
})

export const db = {
    async allBooks() {
        return tx(['books'], 'readonly', t => req2promise(t.objectStore('books').getAll()))
    },
    async getBook(id) {
        return tx(['books'], 'readonly', t => req2promise(t.objectStore('books').get(id)))
    },
    async getFile(id) {
        return tx(['files'], 'readonly', t => req2promise(t.objectStore('files').get(id)))
    },
    async addBook(record, file) {
        return tx(['books', 'files'], 'readwrite', t => {
            t.objectStore('books').put(record)
            t.objectStore('files').put(file, record.id)
        })
    },
    async updateBook(id, patch) {
        return tx(['books'], 'readwrite', async t => {
            const store = t.objectStore('books')
            const rec = await req2promise(store.get(id))
            if (rec) store.put({ ...rec, ...patch })
        })
    },
    async deleteBook(id) {
        return tx(['books', 'files'], 'readwrite', t => {
            t.objectStore('books').delete(id)
            t.objectStore('files').delete(id)
        })
    },
}

// Stable id from file name + size + mtime, so re-importing the same file is a no-op.
export const fileId = file => {
    const key = `${file.name}|${file.size}|${file.lastModified}`
    // two independent 32-bit FNV-1a hashes -> 64-bit hex id
    let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x9e3779b9
    for (let i = 0; i < key.length; i++) {
        const c = key.charCodeAt(i)
        h1 = Math.imul(h1 ^ c, 0x01000193)
        h2 = Math.imul(h2 ^ c, 0x5bd1e995)
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
}
