import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const view = await loadJsx(import.meta.url, `import { DirectoryUsersModalBody, DirectoryMessage } from './teams-roster-directory-view.jsx';
  export const body = (p) => renderToString(<DirectoryUsersModalBody {...p} />);
  export const msg = (text) => renderToString(<DirectoryMessage text={text} />);`);

test('message escapes text', () => {
  assert.equal(view.msg('a <b>'), '<p class="clinical-teams-empty">a &lt;b></p>');
});
