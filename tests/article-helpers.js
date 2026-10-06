const fs = require('node:fs');
const path = require('node:path');
const { mount, scrollPage } = require('./helpers');

const ARTICLE_URL = 'https://x.com/karpathy/status/2002118205729562949';
const articleFixture = fs.readFileSync(path.join(__dirname, 'article-fixture.html'), 'utf8');
const articleEntry = page => page.getByRole('button', { name: '在文章原文中选词', exact: true });
const articleMenu = page => page.locator('.article-menu');
const articleText = (page, id) => page.locator(`#${id}`).textContent();

// The fixture represents public X Articles markup variants; it is not a saved
// live DOM capture and does not emulate iOS's system text-selection menu.
async function mountArticle(page, options = {}) {
  const { beforeInject, ...rest } = options;
  await mount(page, { ...rest, beforeInject: async page => {
    await page.locator('main').evaluate((el, html) => { el.innerHTML = html; }, articleFixture);
    await page.locator('body > header').evaluate(el => { el.textContent = '←　文章'; });
    await page.evaluate(url => { history.replaceState({}, '', url); }, ARTICLE_URL);
    if (beforeInject) await beforeInject(page);
  } });
}

async function centerArticleParagraph(page, id) {
  const nextY = await page.locator(`#${id}`).evaluate(el => {
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.round(scrollY + rect.top + rect.height / 2 - innerHeight * .45));
  });
  await scrollPage(page, nextY);
}

module.exports = { ARTICLE_URL, articleFixture, articleEntry, articleMenu, articleText, mountArticle, centerArticleParagraph };
