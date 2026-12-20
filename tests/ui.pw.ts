import { test, expect } from '@playwright/test'
test('seller can create a category and product, browse, and reset the playground', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByText('Total revenue')).toBeVisible()
  await page.getByLabel('Date range').selectOption('7')
  await page.getByRole('link', { name: 'Categories' }).click()
  await page.getByText('Add category').click()
  await page.getByLabel('Name', { exact: true }).fill('Woollens')
  await page.getByText('Save category').click()
  await expect(page.getByText('Woollens')).toBeVisible()
  await page.getByRole('link', { name: 'Products', exact: true }).click()
  await page.getByText('Add product').click()
  await page.getByLabel('Name', { exact: true }).fill('Wool cap')
  await page
    .getByRole('dialog')
    .getByRole('combobox', { name: 'Category' })
    .selectOption({ label: 'Woollens' })
  await page.getByLabel('Base price').fill('100')
  await page.getByLabel('Variant SKU').fill('CAP-1')
  await page.getByLabel('Quantity').fill('4')
  await page.getByText('Save product').click()
  await expect(page.getByText('Wool cap')).toBeVisible()
  await page.getByRole('link', { name: 'AI Playground' }).click()
  await page.getByText('Say hello').click()
  await page
    .getByText('Welcome!', { exact: false })
    .or(page.getByText(/What are you looking for/))
    .waitFor()
  await page.getByPlaceholder('Ask about your products…').fill('Browse categories')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByText('Woollens').click()
  await page.getByText('Add to cart').click()
  await expect(page.getByText(/Subtotal/)).toBeVisible()
  await page.getByText('Reset', { exact: true }).click()
  await expect(page.getByText('Say hello')).toBeVisible()
})
test('mobile pages fit and themes switch', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of [
    'overview',
    'inventory',
    'orders',
    'conversations',
    'knowledge-base',
    'ai-settings',
    'token-usage',
    'integrations',
    'business-settings',
  ]) {
    await page.goto('/' + path)
    await expect(page.locator('article h1')).toBeVisible()
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(390)
  }
  await page.getByTitle('Change theme').click()
  await expect(page.locator('html')).toHaveClass('dark')
})
test('admin access and seller provisioning', async ({ page }) => {
  await page.goto('/')
  await page.getByTitle('Account', { exact: true }).click()
  await page.getByText('Sign out').click()
  await page.getByLabel('Username').fill('owner')
  await page.getByLabel('Password').fill('Example-12345')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('link', { name: 'Create Seller' }).click()
  for (const [label, value] of [
    ['Business name', 'New store'],
    ['Username', 'newstore'],
    ['Email', 'newstore@example.test'],
    ['Temporary password', 'Sample-pass000'],
  ])
    await page.getByLabel(label).fill(value)
  await page.getByRole('button', { name: 'Create seller' }).click()
  await expect(page.getByText('New store', { exact: true })).toBeVisible()
})
test('imports editable instructions and indexes edited PDF text', async ({ page, context }) => {
  const pdfPage = await context.newPage()
  await pdfPage.setContent('<p>Returns within seven days</p>')
  const pdf = await pdfPage.pdf()
  await pdfPage.close()
  await page.goto('/')
  await page.getByRole('link', { name: 'AI Settings' }).click()
  const upload = page.locator('input[type=file]')
  await upload.setInputFiles({
    name: 'guide.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Use a warm tone'),
  })
  const instructions = page.getByLabel('Custom instructions')
  await expect(instructions).toHaveValue('Use a warm tone')
  await page.getByText('Save changes').click()
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(instructions).toHaveValue('Use a warm tone')
  await page.getByRole('link', { name: 'Knowledge Base' }).click()
  await page.getByText('Add knowledge').click()
  await upload.setInputFiles({ name: 'policy.pdf', mimeType: 'application/pdf', buffer: pdf })
  const content = page.getByRole('textbox', { name: 'Content', exact: true })
  await expect(content).toHaveValue(/seven days/, { timeout: 15000 })
  await content.fill('Returns within ten days')
  await page.getByText('Save and index').click()
  await page.getByText('Edit', { exact: true }).first().click()
  await expect(content).toHaveValue('Returns within ten days')
  await page.getByRole('button', { name: 'Close' }).click()
  await page.getByRole('link', { name: 'AI Playground' }).click()
  await page.getByPlaceholder('Ask about your products…').fill('Returns policy')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/Returns within ten days/)).toBeVisible()
})
