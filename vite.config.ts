import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { viteSingleFile } from 'vite-plugin-singlefile'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  base: './',
  plugins: [
    tailwindcss(),
    viteSingleFile(),
    {
      name: 'offline-policy',
      apply: 'build',
      transformIndexHtml(html) {
        const policy =
          "default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src blob: data:; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'"
        const notices = readFileSync('THIRD-PARTY-NOTICES.txt', 'utf8').replaceAll('-->', '-- >')
        return html
          .replace('<head>', '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '">')
          .replace('</html>', () => '</html>\n<!--\n' + notices + '\n-->')
      },
    },
  ],
  esbuild: { jsx: 'automatic' },
  build: { target: 'es2022', assetsInlineLimit: 10000000, cssCodeSplit: false },
})
