/**
 * Regenerate the install screenshots the manifest points at.
 *
 * A wide screenshot is how a web app tells an installing browser that it is
 * also a desktop app: without one, the richer install UI treats it as
 * mobile-only. They are generated from the running build rather than drawn by
 * hand, so they cannot quietly stop resembling the app.
 *
 *   npm run build && npm run preview &
 *   node scripts/screenshots.mjs
 *
 * The files land in public/screenshots/ and are committed, because the build
 * needs them and CI has no browser.
 */
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const BASE = process.env.REACH_PREVIEW ?? 'http://localhost:4173'
const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'screenshots')

/** The demo account the seeded backend knows, with some activity on it. */
const USER = 'UJ/2021/CVE/0142'

const SIZES = [
  { name: 'wide', width: 1280, height: 800 },
  { name: 'narrow', width: 412, height: 915 },
]

async function signIn(page) {
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.getByLabel('Matriculation or staff number').fill(USER)
  await page.getByLabel('Password').fill('password')
  await page.getByRole('button', { name: /^Sign in$/ }).click()

  // The welcome carousel only appears for a device with no record yet.
  const next = page.getByRole('button', { name: /Continue/ })
  try {
    await next.waitFor({ timeout: 6000 })
    await next.click()
    await next.click()
    await page.getByRole('button', { name: /Start exploring/ }).click()
  } catch {
    /* already onboarded */
  }
}

await mkdir(OUT, { recursive: true })
const browser = await chromium.launch()

for (const { name, width, height } of SIZES) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  await signIn(page)
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' })
  // Let the dashboard's loans and trending land before the shutter.
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/${name}.png` })
  console.log(`${name}.png  ${width}x${height}`)
  await context.close()
}

await browser.close()
