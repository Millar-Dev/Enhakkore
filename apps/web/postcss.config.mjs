import { fileURLToPath } from 'node:url';

const config = {
  plugins: {
    '@tailwindcss/postcss': {},
    // Gives every colour a role, so the colour themes can change it. After Tailwind: it reads the finished rules.
    [fileURLToPath(new URL('./postcss/theme-roles.cjs', import.meta.url))]: {},
  },
};

export default config;
