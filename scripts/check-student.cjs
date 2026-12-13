const { chromium } = require('/opt/freecode-tools/node_modules/playwright');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));

  await page.goto('http://127.0.0.1:3000/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: 'artifacts/01-login.png' });
  console.log('TITLE:', await page.title());
  console.log('H1:', await page.locator('h1').first().innerText());

  // Student sign in
  await page.fill('#username', 'shohrux');
  await page.fill('#password', 'Student!2026');
  await page.click('button.btn-primary');
  await page.waitForSelector('.hero', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'artifacts/02-home.png' });
  console.log('HOME H1:', await page.locator('.hero h1').innerText());
  console.log('STATS:', (await page.locator('.stat .k').allInnerTexts()).join(' | '));

  // History detail with highlights
  await page.goto('http://127.0.0.1:3000/history', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const rows = await page.locator('table tbody tr').count();
  console.log('HISTORY ROWS:', rows);
  if (rows) {
    await page.locator('table tbody tr a', { hasText: 'Open' }).first().click();
    await page.waitForSelector('.transcript', { timeout: 10000 });
    await page.waitForTimeout(800);
    console.log('MARKS:', await page.locator('.transcript .mark').count());
    await page.locator('.transcript .mark').first().click();
    await page.waitForTimeout(400);
    const pop = await page.locator('.popover').isVisible().catch(() => false);
    console.log('POPOVER:', pop);
    if (pop) console.log('POPOVER TEXT:', (await page.locator('.popover').innerText()).slice(0, 160).replace(/\n/g, ' / '));
    await page.screenshot({ path: 'artifacts/03-history-detail.png' });
  }

  await page.goto('http://127.0.0.1:3000/speaking', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'artifacts/04-speaking.png' });
  console.log('SPEAKING H1:', await page.locator('h1').first().innerText());

  await page.goto('http://127.0.0.1:3000/chats', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  console.log('CHAT ITEMS:', await page.locator('.chat-item').count());

  await page.goto('http://127.0.0.1:3000/settings', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  console.log('FOOTER:', (await page.locator('footer').first().innerText()).replace(/\n/g, ' '));

  console.log('ERRORS:', errors.length ? errors.slice(0, 8) : 'none');
  await browser.close();
})();
