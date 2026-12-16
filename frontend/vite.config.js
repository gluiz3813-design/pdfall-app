import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Banner de licença mantido no bundle final. A minificação do esbuild (padrão do
// Vite) remove `output.banner`, então injetamos o comentário no hook
// `generateBundle`, que roda DEPOIS da minificação — assim o banner sobrevive.
// Ver TERCEIROS.md e LICENSE.
const LICENSE_BANNER = '/*! PDFall — © 2026 Dayall. Todos os direitos reservados. | dayall.com.br */'

function licenseBanner() {
  return {
    name: 'pdfall-license-banner',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk') chunk.code = LICENSE_BANNER + '\n' + chunk.code
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), licenseBanner()],
  // Workers são construídos num passe separado — o banner também vai neles.
  worker: {
    plugins: () => [licenseBanner()],
  },
})
