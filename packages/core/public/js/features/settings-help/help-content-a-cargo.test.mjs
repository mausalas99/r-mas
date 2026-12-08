import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `
  import { HelpArticle } from './help-content-view.jsx';
  export { A_CARGO_ARTICLES } from './help-content.mjs';
  export const article = (a) => renderToString(<HelpArticle article={a} />);`);
const { A_CARGO_ARTICLES } = view;

test('the help center holds the six articles for the person in charge', () => {
  assert.equal(new Set(A_CARGO_ARTICLES.map((a) => a.id)).size, 6);
});

for (const a of A_CARGO_ARTICLES) {
  test(`${a.id} has a title, keywords and numbered steps that draw`, () => {
    assert.ok(a.title && a.keywords);
    assert.match(view.article(a), /<ol[^>]*><li>/);
  });
}
