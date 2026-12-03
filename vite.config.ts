import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  // Serve the fetched Fritzing parts and sketches in dev.
  server: { fs: { allow: ['.'] } },
})
