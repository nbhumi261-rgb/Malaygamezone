
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 3000,
    strictPort: true,
    open: 'http://127.0.0.1:3000/'
  },
  build: {
    target: ['chrome109', 'edge109', 'firefox115']
  }
})
