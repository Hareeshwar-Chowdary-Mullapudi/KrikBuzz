require('dotenv').config();

const isProd = process.env.NODE_ENV === 'production';
const jwtSecret = process.env.JWT_SECRET;

// Secure-by-default: production must provide real secrets via the environment.
if (isProd && (!jwtSecret || jwtSecret === 'change-me-in-production')) {
  throw new Error('FATAL: JWT_SECRET must be set to a strong value in production');
}
if (!jwtSecret || jwtSecret === 'change-me-in-production') {
  console.warn('[env] WARNING: using the development JWT_SECRET — set a real one before deploying');
}
if (!process.env.DATABASE_URL) {
  throw new Error('FATAL: DATABASE_URL is not set (see server/.env.example)');
}

module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: jwtSecret || 'dev-only-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  simulatorEnabled: (process.env.SIMULATOR_ENABLED || 'true') === 'true',
  simulatorIntervalMs: parseInt(process.env.SIMULATOR_INTERVAL_MS || '3000', 10),
  demoMatchId: process.env.DEMO_MATCH_ID || 'demo',
  maxOvers: parseInt(process.env.SIM_MAX_OVERS || '20', 10),
  // LLM provider config (filled in when AI features are built)
  llm: {
    provider: process.env.LLM_PROVIDER || '', // gemini | groq | openrouter
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || '',
  },
};
