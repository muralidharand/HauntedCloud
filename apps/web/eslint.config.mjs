import coreWebVitals from 'eslint-config-next/core-web-vitals';
import typescript from 'eslint-config-next/typescript';

const config = [
  { ignores: ['.next/**', '.next-e2e/**', '.next-dev-e2e/**', 'node_modules/**', 'next-env.d.ts', 'tf-loader.cjs', 'playwright-report/**', 'test-results/**'] },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      // Plan-derived text is untrusted: never inject markup.
      'react/no-danger': 'error',
    },
  },
];

export default config;
