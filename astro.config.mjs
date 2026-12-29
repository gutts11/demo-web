// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

import tailwindcss from '@tailwindcss/vite';

// https://astro.build/config
export default defineConfig({
  site: 'https://torvix.ca',
  redirects: {
    '/services/kitchens': '/services/kitchen',
    '/services/bathrooms': '/services/bathroom',
    '/services/additions': '/services/addition',
  },
  integrations: [sitemap({ filter: (page) => !page.includes('/thanks') && !page.includes('/projects/additions') })],
  vite: {
    plugins: [tailwindcss()]
  }
});