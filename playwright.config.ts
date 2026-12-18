import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.pw.ts',
  timeout: 45000,
  use: {
    actionTimeout: 6500,
    baseURL: 'http://127.0.0.1:3099',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: 'npm run dev',
    url: 'http://127.0.0.1:3099/api/me',
    timeout: 60000,
    env: {
      DATABASE_URL: '',
      PORT: '3099',
      DATA_PATH: 'memory://',
      DEMO: '1',
      DEMO_PASSWORD: 'Example-12345',
      AZURE_OPENAI_API_KEY: '',
    },
  },
})
