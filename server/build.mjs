if (process.env.VERCEL && process.env.EMBEDDINGS === 'local') await import('./model-setup.mjs')
