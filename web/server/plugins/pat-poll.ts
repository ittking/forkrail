import { definePlugin } from 'nitro'
import { localServicesConfigured } from '../../src/server/aws.ts'
import { pollPatJobs } from '../../src/server/space-pat-deploy.ts'

export default definePlugin((app) => {
  if (!localServicesConfigured() || (process.env.ORBIT_SPACES !== '1' && !process.env.ORBIT_ADMIN_EMAIL)) return
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try {
      await pollPatJobs()
    } catch {
      console.warn('Orbit GitHub scheduler unavailable')
    } finally {
      running = false
    }
  }, 15000)
  timer.unref()
  app.hooks.hook('close', () => {
    clearInterval(timer)
  })
})
