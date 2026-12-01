/**
 * Captures every screen at mobile, tablet and desktop sizes into docs/screenshots and
 * asserts there is no horizontal overflow (a common responsive failure).
 */
import { expect, test, type Page } from '@playwright/test'

const OUT = '../docs/screenshots'
const VIEWPORTS = {
  mobile: { width: 390, height: 844, isMobile: true, hasTouch: true },
  tablet: { width: 834, height: 1112, isMobile: false, hasTouch: true },
  desktop: { width: 1440, height: 900, isMobile: false, hasTouch: false },
} as const

let tokenUrl: string | null = null

async function noHorizontalOverflow(page: Page) {
  // With mobile emulation the layout viewport grows to fit wide content, so compare against
  // the configured device width rather than window.innerWidth.
  const width = page.viewportSize()!.width
  const overflow = (await page.evaluate(() => document.documentElement.scrollWidth)) - width
  expect(overflow, 'page should not scroll horizontally').toBeLessThanOrEqual(1)
}

async function shot(page: Page, name: string, vp: string) {
  await page.waitForLoadState('networkidle').catch(() => {})
  await noHorizontalOverflow(page)
  await page.screenshot({ path: `${OUT}/${vp}-${name}.png`, fullPage: true, animations: 'disabled' })
}

for (const [vp, size] of Object.entries(VIEWPORTS)) {
  test.describe(`${vp} layouts`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, isMobile: size.isMobile, hasTouch: size.hasTouch })

    test(`public screens (${vp})`, async ({ page }) => {
      await page.goto('/')
      await expect(page.getByText('Live demo data')).toBeVisible()
      await shot(page, '01-landing', vp)

      await page.goto('/login')
      await shot(page, '02-login', vp)

      await page.goto('/q/demo-gp')
      await expect(page.getByRole('button', { name: 'Get my token' })).toBeVisible()
      await shot(page, '10-join', vp)

      if (!tokenUrl) {
        await page.getByLabel('Your name').fill('Screenshot')
        await page.getByRole('button', { name: 'Get my token' }).click()
        await expect(page).toHaveURL(/\/t\//)
        tokenUrl = page.url()
      } else {
        await page.goto(tokenUrl)
      }
      await expect(page.getByText('Your token')).toBeVisible()
      await shot(page, '11-token', vp)
    })

    test(`staff screens (${vp})`, async ({ page }) => {
      const res = await page.request.post('/api/auth/demo')
      expect(res.ok()).toBeTruthy()

      await page.goto('/app')
      await expect(page.getByRole('heading', { name: 'Live queues' })).toBeVisible()
      await shot(page, '03-dashboard', vp)

      await page.goto('/app/queues')
      await expect(page.getByRole('cell', { name: /General consultation/ }).first()).toBeVisible()
      await shot(page, '04-queues', vp)

      await page.getByRole('link', { name: /control room/ }).first().click()
      await expect(page.getByText('Wait if joining now')).toBeVisible()
      await shot(page, '05-control-room', vp)

      await page.getByRole('link', { name: /desk view/ }).first().click()
      await expect(page.getByText('Served here today')).toBeVisible()
      await shot(page, '06-counter-desk', vp)

      await page.goto('/app/analytics')
      await expect(page.getByRole('heading', { name: 'Peak hours' })).toBeVisible()
      await shot(page, '07-analytics', vp)

      await page.goto('/app/settings')
      await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible()
      await shot(page, '08-settings', vp)
    })
  })
}

test('onboarding screen', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/register')
  await page.getByLabel('Your name').fill('Screens')
  await page.getByLabel('Work email').fill(`screens-${Date.now()}@example.com`)
  await page.getByLabel('Password').fill('a-strong-password-1')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Tell us about your organization' })).toBeVisible()
  await shot(page, '09-onboarding', 'desktop')
})
