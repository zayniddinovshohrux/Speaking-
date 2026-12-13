import { defineConfig } from 'vitest/config';

// Tests run against a real MongoDB (in-memory) so tenant scoping, unique
// indexes and query behaviour are genuinely exercised rather than mocked.
export default defineConfig({
  // The UI smoke test renders real client components; use the automatic JSX
  // runtime so those files don't each need a React import while testing.
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['test/**/*.test.js', 'test/**/*.test.jsx'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // One database per file; the suite talks to a live server process.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DISABLE_RATE_LIMIT: '1',
      LOG_LEVEL: 'silent',
      // Reuse the mongod already on this machine instead of downloading one.
      MONGOMS_SYSTEM_BINARY: `${process.env.HOME}/.cache/freecode-deps/mongodb-linux-x86_64-debian12-7.0.14/bin/mongod`,
      MONGOMS_DISABLE_POSTINSTALL: '1',
      MONGOMS_SYSTEM_BINARY_VERSION_CHECK: 'false',
    },
  },
});
