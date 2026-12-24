import { existsSync } from 'node:fs';
import { LIVE_FEED, MELISSA_FEED } from './storms.js';

if (existsSync('.env')) process.loadEnvFile('.env');

export function requireEnv(...names) {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) {
    console.error(`Missing settings: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
    process.exit(1);
  }
}

export const model = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';

// The demo acts as if a hurricane is under way unless this is set to false.
export const demoEvent = process.env.DEMO_EVENT !== 'false';

// The demo hurricane is Melissa, so storm news and shelter status tell the same story.
export const stormFeed = process.env.STORM_FEED_URL || (demoEvent ? MELISSA_FEED : LIVE_FEED);
