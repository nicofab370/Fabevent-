import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      // « prompt » : une nouvelle version ne recharge plus l'appli d'office (saisie en cours perdue) ;
      // une bannière propose « Mettre à jour », sinon elle s'installe à la prochaine ouverture
      registerType: 'prompt',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'FabEvent',
        short_name: 'FabEvent',
        description: 'Gestion de location de matériel et prestation technique',
        lang: 'fr',
        start_url: './',
        display: 'standalone',
        background_color: '#f5f6fa',
        theme_color: '#ffffff',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      // tout est mis en cache pour fonctionner hors ligne, y compris le scanner (wasm) et le lecteur de PDF
      // les pages du serveur (api/public.php : liens de disponibilité, inscription, devis…) ne sont JAMAIS
      // remplacées par l'application en cache : sinon, sur un appareil où FabEvent a déjà été ouvert
      // (ex. Safari sur iPhone), ces liens affichent une page blanche
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,wasm,ttf,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        navigateFallbackDenylist: [/\/api\//, /\.php$/],
        // notifications push (rappels « Mes prestations ») : public/push-sw.js, copié tel quel à la racine du build
        importScripts: ['push-sw.js'],
      },
    }),
  ],
});
