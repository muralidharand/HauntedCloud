/** A `.tf` file imported by the app is its text (a Turbopack loader in next.config.ts, a Vite plugin in vitest.config.ts). */
declare module '*.tf' {
  const content: string;
  export default content;
}
