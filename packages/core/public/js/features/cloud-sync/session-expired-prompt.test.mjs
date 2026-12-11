import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// The dead token is cleared before the login panel opens: if the open fails,
// the user must still see «Sin sesión Nube», and the failure must be logged.
describe('expired Nube session: login panel open fails', () => {
  const withDom = async (fn) => {
    const els = { 'app-nube-session-pill': { hidden: true }, 'profile-nube-session': { hidden: true } };
    const prev = { document: globalThis.document, error: console.error };
    const errors = [];
    globalThis.document = { getElementById: (id) => els[id] || null };
    console.error = (...args) => errors.push(args);
    try {
      await fn(els, errors, await import('./session-expired-prompt.mjs'));
    } finally {
      globalThis.document = prev.document;
      console.error = prev.error;
    }
  };

  it('fails twice: logged once, pill shown, no third try', () => withDom(async (els, errors, m) => {
    let calls = 0;
    await m.openLoginForExpiredSession(() => { calls += 1; throw new Error('chunk load failed'); });
    assert.equal(calls, 2, 'one retry, no loop');
    assert.equal(errors.length, 1);
    assert.equal(errors[0][0], '[nube] expired-session open failed');
    assert.equal(els['app-nube-session-pill'].hidden, false);
    assert.equal(els['profile-nube-session'].hidden, false);
  }));

  it('fails once: the retry opens it, nothing logged', () => withDom(async (els, errors, m) => {
    let calls = 0;
    await m.openLoginForExpiredSession(() => { calls += 1; if (calls === 1) throw new Error('flaky'); });
    assert.equal(calls, 2);
    assert.equal(errors.length, 0);
  }));
});
