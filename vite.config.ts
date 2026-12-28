import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const isProduction = mode === 'production';
    const isQuantaV2 = env.VITE_QUANTA_BACKEND === 'supabase' || process.env.VITE_QUANTA_BACKEND === 'supabase';
    
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      build: {
        outDir: 'dist',
        sourcemap: !isProduction, // Only in development for debugging
        minify: isProduction ? 'terser' : false,
        rollupOptions: {
          output: {
            manualChunks: {
              vendor: ['react', 'react-dom'],
              ui: ['lucide-react'],
              charts: ['recharts']
            }
          }
        },
        terserOptions: {
          compress: {
            drop_console: isProduction, // Remove console.log in production
            drop_debugger: isProduction // Remove debugger statements in production
          }
        }
      },
      plugins: [
        react(),
        ...(isQuantaV2 ? [{
          name: 'quanta-v2-index-security',
          transformIndexHtml(html: string) {
            return html
              .replace(/<script src="https:\/\/cdn\.tailwindcss\.com"><\/script>/, '')
              .replace(/<script>\s*tailwind\.config\s*=\s*\{[\s\S]*?<\/script>/, '')
              .replace('maximum-scale=1.0, user-scalable=no', 'viewport-fit=cover')
              .replace(/<link rel="manifest" href="\/manifest\.json">/, '')
              .replace(/<!-- Register Service Worker for PWA -->[\s\S]*?<\/script>/, '')
              .replace(/<meta name="theme-color" content="#6366f1">/, '<meta name="theme-color" content="#0b1722">')
              .replace(/<meta name="background-color" content="#0f172a">/, '<meta name="background-color" content="#0b1722">')
              .replace(/<link rel="apple-touch-icon"[^>]*>/g, '')
              .replace('</head>', '<link rel="apple-touch-icon" sizes="192x192" href="/icons/quanta-v2-192.png"></head>');
          }
        }] : []),
        VitePWA({
          registerType: 'autoUpdate',
          includeAssets: ['icons/*.svg', 'icons/*.png'],
          manifest: {
            name: 'QUANTA - Finance Tracker',
            short_name: 'QUANTA',
            description: 'Tu asistente financiero inteligente con IA para controlar gastos, ahorros y alcanzar tus metas',
            theme_color: isQuantaV2 ? '#0b1722' : '#6366f1',
            background_color: isQuantaV2 ? '#0b1722' : '#0f172a',
            id: '/',
            display: 'standalone',
            orientation: 'portrait-primary',
            scope: '/',
            start_url: '/',
            lang: 'es',
            categories: ['finance', 'productivity', 'utilities'],
            icons: isQuantaV2 ? [
              {src:'/icons/quanta-v2-192.png',sizes:'192x192',type:'image/png',purpose:'any'},
              {src:'/icons/quanta-v2-512.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}
            ] : [
              {
                src: 'icons/icon-72x72.png',
                sizes: '72x72',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-96x96.png',
                sizes: '96x96',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-128x128.png',
                sizes: '128x128',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-144x144.png',
                sizes: '144x144',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-152x152.png',
                sizes: '152x152',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-192x192.png',
                sizes: '192x192',
                type: 'image/png',
                purpose: 'any maskable'
              },
              {
                src: 'icons/icon-384x384.png',
                sizes: '384x384',
                type: 'image/png',
                purpose: 'any'
              },
              {
                src: 'icons/icon-512x512.png',
                sizes: '512x512',
                type: 'image/png',
                purpose: 'any maskable'
              }
            ],
            shortcuts: isQuantaV2 ? [] : [
              {
                name: 'Agregar Gasto',
                short_name: 'Gasto',
                description: 'Registra un nuevo gasto rápidamente',
                url: '/?action=expense',
                icons: [{ src: 'icons/icon-96x96.png', sizes: '96x96' }]
              },
              {
                name: 'Agregar Ingreso',
                short_name: 'Ingreso',
                description: 'Registra un nuevo ingreso',
                url: '/?action=income',
                icons: [{ src: 'icons/icon-96x96.png', sizes: '96x96' }]
              }
            ]
          },
          workbox: {
            globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
            globIgnores: isQuantaV2 ? ['**/firebase-messaging-sw.js','**/sw.js','**/registerSW.js'] : undefined,
            runtimeCaching: [
              ...(isQuantaV2 ? [{urlPattern: /^https:\/\/[^/]+\.supabase\.co\//i, handler: 'NetworkOnly' as const}] : []),
              {
                urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'google-fonts-cache',
                  expiration: {
                    maxEntries: 10,
                    maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
                  },
                  cacheableResponse: {
                    statuses: [0, 200]
                  }
                }
              },
              {
                urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                handler: 'CacheFirst',
                options: {
                  cacheName: 'gstatic-fonts-cache',
                  expiration: {
                    maxEntries: 10,
                    maxAgeSeconds: 60 * 60 * 24 * 365 // 1 year
                  },
                  cacheableResponse: {
                    statuses: [0, 200]
                  }
                }
              }
            ]
          }
        })
      ],
      define: {
        'process.env.API_KEY': isProduction ? 'undefined' : JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': isProduction ? 'undefined' : JSON.stringify(env.GEMINI_API_KEY),
        'process.env.NODE_ENV': JSON.stringify(mode),
        'process.env.IS_PRODUCTION': JSON.stringify(isProduction)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
