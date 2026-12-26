require('dotenv').config();

// Env values pasted into dashboards (Render/Vercel) often pick up stray
// trailing whitespace/newlines, which would corrupt e.g. the Groq model
// name ("openai/gpt-oss-120b\n" -> 404 model_not_found). Trim everything.
const clean = (v) => (v || '').trim();

const isProd = process.env.NODE_ENV === 'production';
const jwtSecret = clean(process.env.JWT_SECRET);

// Secure-by-default: production must provide real secrets via the environment.
if (isProd && (!jwtSecret || jwtSecret === 'change-me-in-production')) {
  throw new Error('FATAL: JWT_SECRET must be set to a strong value in production');
}
if (!jwtSecret || jwtSecret === 'change-me-in-production') {
  console.warn('[env] WARNING: using the development JWT_SECRET — set a real one before deploying');
}
if (!clean(process.env.DATABASE_URL)) {
  throw new Error('FATAL: DATABASE_URL is not set (see server/.env.example)');
}

module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  databaseUrl: clean(process.env.DATABASE_URL),
  jwtSecret: jwtSecret || 'dev-only-secret-change-me',
  jwtExpiresIn: clean(process.env.JWT_EXPIRES_IN) || '7d',
  // Strip trailing slashes: browsers send Origin without one, so
  // "https://app.vercel.app/" would never match and CORS would reject.
  clientOrigin: clean(process.env.CLIENT_ORIGIN).replace(/\/+$/, '') || 'http://localhost:5173',
  simulatorEnabled: (process.env.SIMULATOR_ENABLED || 'true') === 'true',
  simulatorIntervalMs: parseInt(process.env.SIMULATOR_INTERVAL_MS || '3000', 10),
  demoMatchId: clean(process.env.DEMO_MATCH_ID) || 'demo',
  maxOvers: parseInt(process.env.SIM_MAX_OVERS || '20', 10),
  // LLM provider config (filled in when AI features are built)
  llm: {
    provider: clean(process.env.LLM_PROVIDER), // gemini | groq | openrouter
    apiKey: clean(process.env.LLM_API_KEY),
    model: clean(process.env.LLM_MODEL),
    // Groq requests per day that ball commentary may use, so chat moderation
    // and Ask keep their share of the quota. 0 = no limit.
    commentaryDailyLimit: parseInt(process.env.LLM_COMMENTARY_DAILY_LIMIT || '40', 10),
  },
};
