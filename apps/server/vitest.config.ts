import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@delipake/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)),
      '@delipake/protocol': fileURLToPath(new URL('../../packages/protocol/src/index.ts', import.meta.url)),
    },
  },
});
