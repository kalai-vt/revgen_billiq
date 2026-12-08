import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Keeps test runs from writing agent.log/config.json into the real ~/.revgenai-print-agent of
    // whoever runs them (which a genuinely installed agent on the same machine may be using).
    // Individual tests that need their own directory override this and restore it afterwards.
    env: { REVGENAI_PRINT_AGENT_CONFIG_DIR: join(tmpdir(), 'revgenai-print-agent-tests') },
  },
});
