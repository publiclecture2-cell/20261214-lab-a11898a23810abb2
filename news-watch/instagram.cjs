const { chromium } = require('/usr/local/lib/node_modules/playwright');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto('https://www.instagram.com/hm_son7/', {
      waitUntil: 'domcontentloaded', timeout: 15000,
    });
    const posts = page.locator('main a[href*="/p/"], main a[href*="/reel/"]');
    await posts.first().waitFor({ timeout: 8000 });
    const rows = await posts.evaluateAll(links => links.flatMap(link => {
      const alt = link.querySelector('img')?.alt || '';
      const date = alt.match(/ on ([A-Z][a-z]+ \d{1,2}, \d{4})\./)?.[1];
      return date ? [{url: link.href, date}] : [];
    }));
    console.log(JSON.stringify(rows));
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
