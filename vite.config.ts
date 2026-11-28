import { defineConfig } from 'vite'
import { devtools } from '@tanstack/devtools-vite'

import { tanstackStart } from '@tanstack/react-start/plugin/vite'

import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// GitHub Pages serves a project site under /<repo>/; the deploy workflow sets BASE_PATH.
const base = process.env.BASE_PATH ?? '/'

const config = defineConfig({
  base,
  resolve: { tsconfigPaths: true },
  // Publishes the licences of every bundled npm package next to the app.
  build: { license: { fileName: 'THIRD_PARTY_LICENSES.md' } },
  plugins: [
    devtools(),
    tailwindcss(),
    // Static SPA (ADR 0004): one prerendered shell, everything else runs in the browser.
    tanstackStart({
      // Start derives the router basepath from `base` on its own; setting it again in
      // the router breaks hydration under /<repo>/.
      spa: { enabled: true, prerender: { outputPath: '/index.html' } },
    }),
    viteReact(),
  ],
})

export default config
