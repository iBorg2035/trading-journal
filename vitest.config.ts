import { defineConfig } from 'vitest/config'
import path from 'node:path'

// Some code intentionally reads the LOCAL clock (currentTradingDate, filterByPeriod —
// client-side helpers where the browser's clock is the trader's own, in ET). Pin the
// test process to New York so those tests mean the same thing on any machine.
process.env.TZ = 'America/New_York'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
      // What the online functions import under Deno's names (functions.test.ts runs them here).
      'npm:@supabase/supabase-js@2': '@supabase/supabase-js',
      'jsr:@supabase/functions-js/edge-runtime.d.ts': 'node:util', // only types
    },
  },
  test: {
    environment: 'node',
    include: ['**/*.test.ts'],
    exclude: ['node_modules/**', '.next/**'],
    env: { TZ: 'America/New_York' },
  },
})
