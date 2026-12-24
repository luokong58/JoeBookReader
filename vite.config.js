import { defineConfig } from 'vite'

export default defineConfig({
    // foliate-js relies on relative dynamic imports (epub.js, mobi.js, vendor/*),
    // so keep it out of dependency pre-bundling.
    optimizeDeps: {
        exclude: ['foliate-js'],
        include: ['mammoth', 'jschardet'],
    },
    server: { host: true, port: 5173 },
    build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
})
