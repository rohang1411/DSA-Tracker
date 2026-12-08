import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// `base: './'` makes the build work from any path: localhost, a GitHub Pages project site
// (https://user.github.io/DSA-Tracker/) or a folder inside a portfolio repo. Routing is hash-based,
// so no server rewrite rules are needed.
export default defineConfig({
  base: './',
  plugins: [react()],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
