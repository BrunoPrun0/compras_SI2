import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

// https://vite.dev/config/
// Puertos configurables en frontend/.env: en la demo todos los módulos corren en el mismo
// computador, y el portal de RRHH abre Compras en la URL acordada (http://localhost:<puerto>/).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react()],
    server: {
      port: Number(env.FRONTEND_PORT) || 5173,
      strictPort: true, // si el puerto está ocupado, falla en vez de elegir otro sin avisar
      proxy: {
        '/api': {
          target: env.API_PROXY_TARGET || 'http://localhost:3000',
          changeOrigin: true,
        },
      },
    },
  };
});
