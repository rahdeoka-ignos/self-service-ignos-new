import { defineConfig, type Plugin } from 'vite'
import fs from 'fs'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

// public/ also holds this computer's runtime data (customer photos, thumbnails). Vite copies all of
// public/ into dist/, and dist/ goes into the desktop app installer, so drop those folders again.
const RUNTIME_DATA_IN_PUBLIC = ['photos', 'thumbnails']

function stripRuntimeData(): Plugin {
  let outDir = 'dist'
  return {
    name: 'pocip-strip-runtime-data',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      for (const dir of RUNTIME_DATA_IN_PUBLIC) {
        fs.rmSync(path.join(outDir, dir), { recursive: true, force: true })
      }
    },
  }
}

export default defineConfig({
  plugins: [
    // The React and Tailwind plugins are both required for Make, even if
    // Tailwind is not being actively used – do not remove them
    react(),
    tailwindcss(),
    stripRuntimeData(),
  ],
  resolve: {
    alias: {
      // Alias @ to the src directory
      '@': path.resolve(__dirname, './src'),
    },
  },

  // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
  assetsInclude: ['**/*.svg', '**/*.csv'],
})
