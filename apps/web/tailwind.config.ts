import type { Config } from 'tailwindcss';
import { tailwindColors } from './src/analyst/tokens';

// Loaded from globals.css with `@config`. Colours come from the single token module.
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: tailwindColors(),
    },
  },
};

export default config;
