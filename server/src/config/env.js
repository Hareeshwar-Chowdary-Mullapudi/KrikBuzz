require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT || '4000', 10),
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET || 'dev-only-secret-change-me',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  simulatorEnabled: (process.env.SIMULATOR_ENABLED || 'true') === 'true',
  simulatorIntervalMs: parseInt(process.env.SIMULATOR_INTERVAL_MS || '3000', 10),
  demoMatchId: process.env.DEMO_MATCH_ID || 'demo',
  // LLM provider config (filled in when AI features are built)
  llm: {
    provider: process.env.LLM_PROVIDER || '', // gemini | groq | openrouter
    apiKey: process.env.LLM_API_KEY || '',
    model: process.env.LLM_MODEL || '',
  },
};
