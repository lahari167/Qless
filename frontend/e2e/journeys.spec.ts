import { devices, expect, test, type Browser, type Page } from '@playwright/test'

const uid = () => Math.random().toString(36).slice(2, 8)

async function customerPage(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ ...devices['Pixel 7'] })
  return ctx.newPage()
}

async function join(browser: Browser, url: string, name: string) {
  const page = await customerPage(browser)
  await page.goto(url)
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Get my token' }).click()
  await expect(page).toHaveURL(/\/t\/[0-9a-f-]+#/)
  return page
}

test('staff onboarding, customer join, call, serve and complete', async ({ page, browser }) => {
  const email = `owner-${uid()}@example.com`

  // --- register + onboarding
  await page.goto('/register')
  await page.getByLabel('Your name').fill('Dana Owner')
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password').fill('a-strong-password-1')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/\/onboarding/)

  await page.getByLabel('Organization name').fill(`E2E Clinic ${uid()}`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Queue name').fill('Front desk')
  await page.getByLabel('Token prefix').fill('F')
  await page.getByLabel('Avg. minutes').fill('3')
  await page.getByLabel('Counters').fill('2')
  await page.getByRole('button', { name: 'Create and open control room' }).click()
  await expect(page).toHaveURL(/\/app\/queues\/[0-9a-f-]+$/)
  await expect(page.getByRole('heading', { name: 'Front desk' })).toBeVisible()

  // Queue starts paused; open it.
  await expect(page.getByText('Joins are paused')).toBeVisible()
  await page.getByRole('group', { name: 'Queue status' }).getByRole('button', { name: 'Open' }).click()
  await expect(page.getByRole('button', { name: 'Pause joins' })).toBeVisible()

  // --- share link
  await page.getByRole('button', { name: 'Share' }).click()
  const dialog = page.getByRole('dialog')
  const publicUrl = (await dialog.locator('p.font-mono').innerText()).trim()
  expect(publicUrl).toMatch(/\/q\/[a-z0-9]{8}$/)
  await expect(dialog.getByRole('img', { name: /QR code/ })).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()

  // --- customer joins on a phone
  const riya = await join(browser, publicUrl, 'Riya')
  await expect(riya.getByText('F-001')).toBeVisible()
  await expect(riya.getByText('You’re next')).toBeVisible()
  await expect(riya.getByText('Almost your turn')).toBeVisible()

  // Staff sees them in the waiting list (polling)
  const waiting = page.locator('section', { has: page.getByRole('heading', { name: /^Waiting/ }) })
  await expect(waiting.getByText('Riya')).toBeVisible()

  // --- call, start, complete
  await page.getByRole('button', { name: 'Call next' }).first().click()
  await expect(riya.getByRole('heading', { name: 'Please go to Counter 1' })).toBeVisible()
  await expect(riya).toHaveTitle(/Your turn|F-001/)

  await page.getByRole('button', { name: 'Start service' }).click()
  await expect(riya.getByRole('heading', { name: 'Being served at Counter 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Complete' }).click()
  await expect(riya.getByRole('heading', { name: 'All done — thank you' })).toBeVisible()

  // --- a second customer leaves the queue themselves
  const sam = await join(browser, publicUrl, 'Sam')
  await expect(sam.getByText('F-002')).toBeVisible()
  await sam.getByRole('button', { name: 'Leave the queue' }).click()
  await sam.getByRole('dialog').getByRole('button', { name: 'Leave queue' }).click()
  await expect(sam.getByRole('heading', { name: 'Token cancelled' })).toBeVisible()

  // --- two counters calling never get the same customer
  await join(browser, publicUrl, 'Ana')
  await join(browser, publicUrl, 'Ben')
  await expect(waiting.getByText('Ben')).toBeVisible()
  const calls = page.getByRole('button', { name: 'Call next' })
  await expect(calls).toHaveCount(2)
  // Fire both counters' clicks in the same tick (real mouse clicks would be serialised).
  await Promise.all([calls.nth(0).dispatchEvent('click'), calls.nth(1).dispatchEvent('click')])
  const counters = page.locator('section', { has: page.getByRole('heading', { name: 'Counters' }) })
  await expect(counters.getByText('F-003')).toBeVisible()
  await expect(counters.getByText('F-004')).toBeVisible()
  await expect(waiting.getByText('Nobody is waiting')).toBeVisible()

  // --- a no-show can be returned to the queue
  await counters.getByRole('button', { name: 'No-show' }).first().click()
  await page.getByRole('button', { name: 'Return to queue' }).click()
  await expect(waiting.getByText(/^F-00[34]$/)).toBeVisible()

  // --- analytics reflects real activity
  await page.getByRole('link', { name: 'Analytics' }).click()
  const customers = page.locator('dt', { hasText: /^Customers$/ }).locator('xpath=following-sibling::dd[1]')
  await expect(customers).toHaveText('4')

  // --- sign out
  await page.getByRole('button', { name: 'Sign out' }).first().click()
  await expect(page).toHaveURL(/\/login/)
})

test('counter desk keyboard workflow', async ({ page, browser }) => {
  await page.goto('/register')
  await page.getByLabel('Your name').fill('Desk Tester')
  await page.getByLabel('Work email').fill(`desk-${uid()}@example.com`)
  await page.getByLabel('Password').fill('a-strong-password-1')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Organization name').fill(`Desk Org ${uid()}`)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Counters').fill('1')
  await page.getByRole('button', { name: 'Create and open control room' }).click()
  await page.getByRole('group', { name: 'Queue status' }).getByRole('button', { name: 'Open' }).click()
  await page.getByRole('button', { name: 'Share' }).click()
  const url = (await page.getByRole('dialog').locator('p.font-mono').innerText()).trim()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()

  await join(browser, url, 'Kai')
  await page.getByRole('link', { name: /desk view/ }).click()
  await expect(page.getByText(/-001 is next/)).toBeVisible()

  await page.keyboard.press('n')
  await expect(page.getByText('Calling')).toBeVisible()
  await expect(page.getByText('Kai')).toBeVisible()
  await page.keyboard.press('s')
  await expect(page.getByText('Now serving')).toBeVisible()
  await page.keyboard.press('c')
  await expect(page.getByText('Nobody waiting')).toBeVisible()
  await expect(page.locator('dt', { hasText: 'Served here today' }).locator('xpath=following-sibling::dd[1]')).toHaveText('1')
})

test('demo workspace opens with seeded data and live analytics', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Live demo data')).toBeVisible()
  await page.getByRole('button', { name: 'Explore the live demo' }).click()
  await expect(page).toHaveURL(/\/app$/)
  await expect(page.getByText('Demo workspace')).toBeVisible()
  await expect(page.getByRole('link', { name: 'General consultation' }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Analytics' }).click()
  await expect(page.getByRole('heading', { name: 'Peak hours' })).toBeVisible()
  await page.getByRole('radio', { name: '7d' }).click()
  await expect(page).toHaveURL(/days=7/)
})

test('invalid token links and unknown queues show clear errors', async ({ page }) => {
  await page.goto('/q/doesnotexist')
  await expect(page.getByRole('heading', { name: 'Queue not found' })).toBeVisible()
  await page.goto('/t/00000000-0000-0000-0000-000000000000#bad')
  await expect(page.getByRole('heading', { name: /We can.t show this token/ })).toBeVisible()
  await page.goto('/app')
  await expect(page).toHaveURL(/\/login/)
})
