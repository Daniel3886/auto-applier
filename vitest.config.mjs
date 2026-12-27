import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['.claude/skills/*/tests/**/*.test.{mjs,mts}', 'lib/tests/**/*.test.{mjs,mts}', 'tests/**/*.test.mts'],
  },
});
