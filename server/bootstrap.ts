import { provision } from './auth/index.js'
import { env } from './db.js'
await provision(
  {
    name: 'Platform',
    email: env.ADMIN_EMAIL,
    username: env.ADMIN_USERNAME,
    password: env.ADMIN_PASSWORD,
    tokens: 0,
  },
  'bootstrap',
  true,
)
console.log('Admin created. Change the temporary password on login.')
