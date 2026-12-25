/**
 * Accessibility audit: every route, both themes, phone and desktop widths.
 *
 * Checked against WCAG 2.1 A and AA. The README claims that standard, and the
 * claim went unverified for most of this project's life — when it was finally
 * run it found the brand blue failing as link text at 4.27:1, and the active
 * sidebar item invisible in dark theme at 2.05:1.
 *
 * Needs a running production preview, because the service worker and the real
 * bundle are part of what is being audited:
 *
 *   npm run build && npm run preview &
 *   npm run a11y
 *
 * Reports each failing element with the colours and ratio axe measured, so a
 * fix can be chosen numerically rather than by eye.
 */
import { createRequire } from 'node:module'
const require = createRequire('/home/user/REACH-library/package.json')
const { chromium } = require('playwright')
const AxeBuilder = require('@axe-core/playwright').default
const BASE = process.env.REACH_PREVIEW ?? 'http://localhost:4173'
const ROUTES = ['/', '/search', '/community', '/tools', '/profile', '/rewards',
                '/notifications', '/settings', '/resource/r-005', '/tools/spaces',
                '/tools/librarian', '/tools/map', '/tools/help']
const browser = await chromium.launch()
const found = new Map()

async function audit(width, height, theme, label) {
  const ctx = await browser.newContext({ viewport: { width, height } })
  const page = await ctx.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.getByLabel('Matriculation or staff number').fill('UJ/2021/CVE/0142')
  await page.getByLabel('Password').fill('password')
  await page.getByRole('button', { name: /^Sign in$/ }).click()
  const cont = page.getByRole('button', { name: /Continue/ })
  try { await cont.waitFor({ timeout: 5000 }); await cont.click(); await cont.click(); await page.getByRole('button', { name: /Start exploring/ }).click() } catch {}
  for (const route of ROUTES) {
    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' })
    if (theme === 'dark') await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
    await page.waitForTimeout(600)
    const r = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze()
    for (const v of r.violations) for (const n of v.nodes) {
      const d = n.any?.[0]?.data ?? {}
      const key = `${v.id}|${n.target.join(' ')}|${d.fgColor}|${d.bgColor}`
      if (!found.has(key)) found.set(key, {
        id: v.id, impact: v.impact, target: n.target.join(' '),
        fg: d.fgColor, bg: d.bgColor, ratio: d.contrastRatio, expected: d.expectedContrastRatio,
        html: n.html.slice(0, 110).replace(/\s+/g, ' '), where: new Set(),
      })
      found.get(key).where.add(`${label}${route}`)
    }
  }
  await ctx.close()
}
await audit(412, 915, 'light', 'phone-light')
await audit(412, 915, 'dark', 'phone-dark')
await audit(1280, 800, 'light', 'desk-light')
await audit(1280, 800, 'dark', 'desk-dark')
await browser.close()
if (!found.size) {
  console.log(`CLEAN: no WCAG 2.1 A/AA violations across ${ROUTES.length} routes x 2 themes x 2 widths.`)
}
for (const v of found.values()) {
  console.log(`[${v.impact}] ${v.id}  ${v.fg ?? ''} on ${v.bg ?? ''}  ${v.ratio ?? '?'}:1 (need ${v.expected ?? '?'})`)
  console.log(`   ${v.target}`)
  console.log(`   ${v.html}`)
  console.log(`   ${[...v.where].slice(0,4).join(', ')}${v.where.size>4?' …':''}`)
}

// Fail the command so this can gate a release.
if (found.size) process.exitCode = 1
