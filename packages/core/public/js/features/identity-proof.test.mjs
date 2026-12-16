/**
 * Whose user this computer opens. An existing @usuario needs proof (the Nube session is that person),
 * a refused Nube sign-in leaves nothing behind, and a Nube sign-in never renames another person's user.
 * The real screens' code over real databases; only Electron's channels and the Nube server are fakes.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from '../../../lib/db/schema.mjs';
import * as A from '../../../lib/db/clinical-access-db.mjs';

const store = new Map();
const tabStore = new Map();
const storageOver = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) });
globalThis.localStorage = storageOver(store);
globalThis.sessionStorage = storageOver(tabStore);
globalThis.requestAnimationFrame = (fn) => setTimeout(fn, 0);
let fields = {};
const node = (value = '') => ({
  value, hidden: true, textContent: '', dataset: {}, style: {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  children: [], setAttribute() {}, removeAttribute() {}, getAttribute: () => null, querySelector: () => null, querySelectorAll: () => [],
  appendChild() {}, append() {}, remove() {}, addEventListener() {},
});
globalThis.document = {
  getElementById: (id) => fields[id] || null, querySelector: () => null, querySelectorAll: () => [], createElement: () => node(),
  dispatchEvent: () => true, addEventListener() {}, body: node(), documentElement: node(),
};
globalThis.HTMLButtonElement = globalThis.HTMLInputElement = class {};
globalThis.window = { addEventListener() {}, dispatchEvent() {}, localStorage, document, location: { href: 'http://localhost/' } };

/** Fake Nube: accounts, sign-in, sign-up, «who am I». Everything after sign-in stops. */
const nube = { online: true, accounts: {}, tokens: {} };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  if (!nube.online) throw new TypeError('Failed to fetch');
  const path = new URL(String(url)).pathname.replace(/^.*\/v1/, '');
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const session = (username) => {
    const token = `tok-${username}`;
    nube.tokens[token] = username;
    return json(200, { token, user: { id: `n-${username}`, username, displayName: `${username} en Nube` } });
  };
  if (path === '/auth/register') {
    if (nube.accounts[body.username]) return json(409, { error: 'conflict', message: 'Ese usuario ya existe.' });
    nube.accounts[body.username] = body.password;
    return session(body.username);
  }
  if (path === '/auth/login') {
    return nube.accounts[body.username] === body.password
      ? session(body.username)
      : json(401, { error: 'invalid_credentials', message: 'Usuario o contraseña incorrectos.' });
  }
  if (path === '/auth/me') {
    const username = nube.tokens[String(new Headers(init.headers).get('authorization')).replace('Bearer ', '')];
    return username ? json(200, { user: { id: `n-${username}`, username, displayName: `${username} en Nube` } }) : json(401, { error: 'auth_required' });
  }
  if (path === '/auth/username') {
    if (nube.accounts[body.username]) return json(409, { error: 'conflict', message: 'Ese usuario ya existe.' });
    nube.accounts[body.username] = PASS;
    return json(200, { user: { username: body.username } });
  }
  return json(500, { error: 'stop', message: 'alto sintético' });
};

const { clinicalSessionContext: ctx } = await import('../clinical-session-context.mjs');
const { readRpcSettings } = await import('../clinical-settings.mjs');
const runtime = await import('../clinical-access-runtime.mjs');
const { setCloudSyncToken, getCloudSyncToken } = await import('./cloud-sync/settings.mjs');
const { handleUsernameStepSubmit, handleResumeIdentityClick } = await import('./clinical-onboarding-handlers.mjs');
const { handleExistingAccountLoginSubmit } = await import('./clinical-onboarding-existing-login.mjs');
const { handleClinicalRegistrationSubmit } = await import('./clinical-registration-submit.mjs');
const { submitLocalOnlyProfile } = await import('./clinical-onboarding-local-submit.mjs');
const { claimClinicalUsernameIfNeeded } = await import('./clinical-teams/teams-roster-profile-claim.mjs');
const { renameNubeUsername } = await import('./clinical-teams/teams-roster-profile.mjs');
const { handleLogin } = await import('./cloud-sync/panel-conexion-handlers.mjs');
const { connectedBodyModel } = await import('./cloud-sync/panel-conexion-views.mjs');

const PASS = 'clave-demo-1234';
let db;
const users = () => db.prepare('SELECT user_id, username, clinical_name, rank, sala, is_program_admin FROM users ORDER BY username').all();
const byHandle = (h) => users().find((u) => u.username === h);
/** Same body as the app's database channels. */
function bindIpc() {
  const ipc = (fn) => async (p) => { try { return { ok: true, ...fn(p || {}) }; } catch (e) { return { ok: false, error: e.message }; } };
  window.electronAPI = window.rplusDb = {
    dbClinicalLoadAll: ipc(() => ({})),
    dbClinicalAccessBootstrap: ipc((p) => ({ user: A.resolveBootstrapClinicalUser(db, p), guardias: [], orphans: [] })),
    dbClinicalUserLookup: ipc((p) => ({ user: A.resolveClinicalUserByUsername(db, p) })),
    dbClinicalUsernameClaim: ipc((p) => ({ profile: A.claimUsername(db, p) })),
    dbClinicalProfileUpsert: ipc((p) => ({ profile: A.upsertClinicalProfile(db, p) })),
    dbClinicalProfileGet: ipc((p) => ({ profile: A.getClinicalProfile(db, p.userId) })),
    dbClinicalIdentityResume: ipc((p) => {
      const user = A.attachClinicalIdentityByUsername(db, p.username);
      const moved = p.fromUserId && p.fromUserId !== user.userId
        ? A.migrateTeamMemberships(db, { fromUserId: p.fromUserId, toUserId: user.userId }).moved : 0;
      return { user, guardias: [], membershipMoved: moved };
    }),
  };
}
const launch = () => runtime.bootstrapClinicalAccess(readRpcSettings(), readRpcSettings().clientId);
const addUser = (handle, name, { sala = 'Sala 1', admin = 0 } = {}) => {
  const { userId } = A.ensureClinicalUser(db, { clientId: `otra-${handle}`, rank: 'R3', sala, clinicalName: name });
  A.claimUsername(db, { userId, username: handle });
  db.prepare('UPDATE users SET is_program_admin = ? WHERE user_id = ?').run(admin, userId);
  return userId;
};
const nubeLogin = (username) => {
  nube.accounts[username] = PASS;
  nube.tokens[`tok-${username}`] = username;
  setCloudSyncToken(`tok-${username}`, { remember: true });
};
const form = (extra = {}) => {
  fields = { 'onboard-error': node(), 'onboard-username': node('demo_dos'), 'onboard-clinical-name': node('Dos Demo'), 'onboard-rank': node('R2'), 'onboard-sala': node('Sala 1'), 'onboard-nube-password': node(PASS) };
  for (const [k, v] of Object.entries(extra)) fields[k] = node(v);
};
const error = () => (fields['onboard-error'].hidden ? '' : fields['onboard-error'].textContent);
const submit = () => handleUsernameStepSubmit({ preventDefault() {} });
/** Nothing about a person is stored: only the unnamed device user, and the form still has to be filled. */
function assertNoIdentity(before) {
  assert.deepEqual(users(), before);
  assert.equal(ctx.user.username, 'lc_demo_pc');
  const s = readRpcSettings();
  assert.equal(s.clinicalRegistered, undefined);
  assert.equal(s.clinicalUsername, undefined);
}

beforeEach(async () => {
  store.clear();
  tabStore.clear();
  Object.assign(nube, { online: true, accounts: {}, tokens: {} });
  db = new Database(':memory:');
  applyMigrations(db);
  bindIpc();
  store.set('rpc-settings', JSON.stringify({ clientId: 'lc_demo_pc', cloudSyncUrl: 'http://nube.test' }));
  ctx.user = null;
  await launch();
  form();
});

describe('first run: the profile form', () => {
  it('refused by Nube («Ese usuario ya existe.»): no local user is left behind, here or after a restart', async () => {
    nube.accounts.demo_dos = 'otra-clave-123';
    for (const seen of [false, true]) {
      if (seen) addUser('demo_dos', 'Dos Verdadero', { admin: 1 }); // the owner of that @usuario is in this database
      const before = users();
      await submit();
      assert.equal(error(), 'Ese usuario ya existe.');
      assertNoIdentity(before);
      await launch();
      assertNoIdentity(before);
    }
    assert.equal(getCloudSyncToken(), '');
  });

  it('no network, a ward with Nube: no local user with an unproven @usuario', async () => {
    nube.online = false;
    const before = users();
    await submit();
    assert.notEqual(error(), '');
    assertNoIdentity(before);
  });

  it('a new @usuario that Nube accepts becomes this computer’s user, and a restart without network opens it', async () => {
    await submit();
    const me = byHandle('demo_dos');
    assert.deepEqual([me.clinical_name, me.rank, me.sala], ['Dos Demo', 'R2', 'Sala 1']);
    assert.equal(users().length, 1, 'the device user took the name, no second user');
    assert.equal(readRpcSettings().clinicalRegistered, true);
    nube.online = false;
    ctx.user = null;
    await launch();
    assert.equal(ctx.user.user_id, me.user_id);
  });

  it('Nube accepts an @usuario that is already in this database: that user opens (Nube is the proof)', async () => {
    const old = addUser('demo_dos', 'Dos Viejo');
    await submit();
    assert.equal(ctx.user.user_id, old);
    assert.equal(byHandle('demo_dos').clinical_name, 'Dos Demo');
  });

  it('an @usuario that is the start of someone else’s is a new person', async () => {
    const other = addUser('demo_dos_bis', 'Bis Demo');
    await submit();
    assert.equal(error(), 'No se pudo asegurar la sala nube.', 'only the fake server stops here');
    assert.notEqual(ctx.user.user_id, other);
    assert.equal(byHandle('demo_dos').clinical_name, 'Dos Demo');
  });

  it('another person’s user is open: the sign-up opens a new user and does not touch that one', async () => {
    const owner = addUser('demo_uno', 'Uno Demo', { admin: 1 });
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalUserId: owner, clinicalUsername: 'demo_uno' }));
    await launch();
    const before = byHandle('demo_uno');
    await submit();
    assert.deepEqual(byHandle('demo_uno'), before);
    assert.equal(ctx.user.username, 'demo_dos');
    assert.notEqual(ctx.user.user_id, owner);
    assert.equal(readRpcSettings().clinicalUserId, ctx.user.user_id);
  });

  it('only this computer, no Nube and no network: works as before', async () => {
    nube.online = false;
    const res = await submitLocalOnlyProfile('Usuario Demo', 'R1', null);
    assert.equal(res.ok, true);
    assert.equal(readRpcSettings().clinicalRegistered, true);
    assert.equal(users()[0].clinical_name, 'Usuario Demo');
  });
});

describe('an existing @usuario opens only with proof', () => {
  let owner;
  beforeEach(() => { owner = addUser('demo_uno', 'Uno Demo', { admin: 1 }); });
  const resume = () => runtime.resumeClinicalIdentityByUsername('demo_uno', readRpcSettings(), 'lc_demo_pc');

  it('signed out, signed in as someone else, or an expired session: refused', async () => {
    assert.match((await resume()).error, /inicia sesión en Nube como @demo_uno/);
    nubeLogin('demo_dos');
    assert.match((await resume()).error, /inicia sesión en Nube como @demo_uno/);
    setCloudSyncToken('tok-viejo', { remember: true });
    assert.equal((await resume()).ok, false);
    assert.equal(ctx.user.username, 'lc_demo_pc');
  });

  it('no network: refused with its own reason', async () => {
    nubeLogin('demo_uno');
    nube.online = false;
    assert.match((await resume()).error, /No se pudo comprobar en Nube/);
  });

  it('signed in as that person: opens, and the teams of the open user move to it', async () => {
    const team = A.createTeam(db, { name: 'Demo', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: owner }).team_id;
    A.addTeamMember(db, team, ctx.user.user_id, { subAreaFraction: 'A1' });
    nubeLogin('demo_uno');
    assert.equal((await resume()).ok, true);
    assert.equal(ctx.user.user_id, owner);
    assert.deepEqual(A.listTeamMembers(db, team).map((m) => m.username), ['demo_uno']);
  });

  it('the @usuario this computer saved as its own opens with no network', async () => {
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalUsername: 'demo_uno' }));
    nube.online = false;
    assert.equal((await resume()).ok, true);
    assert.equal(ctx.user.user_id, owner);
  });

  it('every screen goes through the same check: «Recuperar mi usuario», «Mi perfil», the registration window', async () => {
    const before = users();
    form({ 'onboard-username': 'demo_uno' });
    await handleResumeIdentityClick();
    assert.match(error(), /inicia sesión en Nube como @demo_uno/);

    assert.equal(await claimClinicalUsernameIfNeeded('demo_uno', 'Sala 1', { confirm: async () => 'confirm' }), false);

    fields = { 'clinical-reg-error': node(), 'clinical-reg-username': node('demo_uno'), 'clinical-reg-name': node('Otro'), 'clinical-reg-rank': node('R1'), 'clinical-reg-sala': node('Sala 1') };
    await handleClinicalRegistrationSubmit({ runtime: {}, closeModal() { assert.fail('closed'); } });
    assert.match(fields['clinical-reg-error'].textContent, /inicia sesión en Nube como @demo_uno/);

    assert.deepEqual(users(), before);
    assert.equal(ctx.user.username, 'lc_demo_pc');
    await launch();
    assert.equal(ctx.user.username, 'lc_demo_pc');
  });
});

describe('«Ya tengo cuenta»: moving to a computer with a Nube sign-in', () => {
  const login = async (username, password = PASS) => {
    fields = { 'onboard-existing-error': node(), 'onboard-existing-username': node(username), 'onboard-existing-password': node(password), 'onboard-existing-sala': node('Sala 1') };
    await handleExistingAccountLoginSubmit({ preventDefault() {} });
  };

  it('a wrong password leaves nothing', async () => {
    nube.accounts.demo_dos = PASS;
    const before = users();
    await login('demo_dos', 'clave-mala-1234');
    assert.equal(fields['onboard-existing-error'].textContent, 'Usuario o contraseña incorrectos.');
    assertNoIdentity(before);
  });

  it('a fresh computer: the device user takes the account’s @usuario', async () => {
    nube.accounts.demo_dos = PASS;
    await login('demo_dos');
    assert.equal(users().length, 1);
    assert.deepEqual([users()[0].username, users()[0].clinical_name], ['demo_dos', 'demo_dos en Nube']);
    ctx.user = null;
    nube.online = false;
    await launch();
    assert.equal(ctx.user.username, 'demo_dos');
  });

  it('a person already in this database keeps their own rank and id', async () => {
    const id = addUser('demo_dos', 'Dos Demo');
    nube.accounts.demo_dos = PASS;
    await login('demo_dos');
    assert.equal(ctx.user.user_id, id);
    assert.equal(byHandle('demo_dos').rank, 'R3');
  });

  it('another person’s user is open: theirs stays, the account gets its own', async () => {
    const owner = addUser('demo_uno', 'Uno Demo', { admin: 1 });
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalUserId: owner, clinicalUsername: 'demo_uno' }));
    await launch();
    const before = byHandle('demo_uno');
    nube.accounts.demo_dos = PASS;
    await login('demo_dos');
    assert.deepEqual(byHandle('demo_uno'), before);
    assert.equal(byHandle('demo_dos').user_id, ctx.user.user_id);
    assert.equal(byHandle('demo_dos').rank, 'R1', 'not the rank of the other person');
    assert.equal(readRpcSettings().clinicalUserId, ctx.user.user_id);
  });
});

describe('signing in to Nube in Conexión', () => {
  const login = async (username) => {
    nube.accounts[username] = PASS;
    const values = { '[data-cloud-login-user]': node(username), '[data-cloud-login-pass]': node(PASS) };
    let cloudUser = null;
    const toasts = [];
    const { createCloudSyncApi } = await import('./cloud-sync/api-client.mjs');
    await handleLogin({
      section: { querySelector: (q) => values[q] || null },
      getApi: () => createCloudSyncApi({ getBaseUrl: () => 'http://nube.test', getToken: getCloudSyncToken }),
      getCloudSyncToken, setCloudSyncToken, saveUrlFromUi: async () => {}, renderAfterAuth() {}, tryAutoEnsureTurnRoom: async () => null,
      setCloudUser: (u) => { cloudUser = u; }, getCloudUser: () => cloudUser, handleOpenRotation: async () => {},
      toast: (m) => toasts.push(m),
    });
    return { cloudUser, toasts };
  };
  const openAs = async (handle, name) => {
    const id = addUser(handle, name, { admin: 1 });
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalUserId: id, clinicalUsername: handle, clinicalDisplayName: name, clinicalRegistered: true }));
    await launch();
  };

  it('as another person: the open user, its saved settings and its session do not change, and the screen says so', async () => {
    await openAs('demo_uno', 'Uno Demo');
    const [before, saved] = [users(), store.get('rpc-settings')];
    const { cloudUser, toasts } = await login('demo_dos');
    assert.deepEqual(users(), before);
    assert.equal(store.get('rpc-settings'), saved);
    assert.equal(ctx.user.username, 'demo_uno');
    assert.ok(toasts.includes('Entraste a Nube como @demo_dos, pero esta computadora sigue como @demo_uno.'), toasts.join(' | '));
    const { identity } = connectedBodyModel({ cloudUser, room: null, displaySala: 'Sala 1', url: '' });
    assert.deepEqual([identity.handle, identity.otherLocal], ['demo_dos', 'demo_uno']);
  });

  it('as the same person: no warning', async () => {
    await openAs('demo_uno', 'Uno Demo');
    const { cloudUser, toasts } = await login('demo_uno');
    assert.equal(toasts.some((t) => t.includes('sigue como')), false);
    assert.equal(connectedBodyModel({ cloudUser, room: null, displaySala: 'Sala 1', url: '' }).identity.otherLocal, undefined);
  });

  it('an unnamed user (only this computer until now) still takes the account’s @usuario', async () => {
    await submitLocalOnlyProfile('Usuario Demo', 'R1', null);
    await login('demo_dos');
    assert.deepEqual(users().map((u) => u.username), ['demo_dos']);
  });
});

describe('«Mi perfil» with another person’s user open', () => {
  let owner;
  let asked;
  const change = (username, answer = 'confirm') => {
    asked = [];
    return claimClinicalUsernameIfNeeded(username, 'Sala 1', { confirm: async (q) => { asked.push(q.title); return answer; } });
  };
  const openOwner = async () => {
    owner = addUser('demo_uno', 'Uno Demo', { admin: 1 });
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalUserId: owner, clinicalUsername: 'demo_uno', clinicalRegistered: true }));
    await launch();
    assert.equal(ctx.user.user_id, owner);
  };
  beforeEach(openOwner);

  it('the Nube @usuario is not in this database yet: it opens as a new user, the open one stays as it is', async () => {
    const before = byHandle('demo_uno');
    nubeLogin('demo_dos');
    assert.equal(await change('demo_dos'), 'opened');
    assert.deepEqual(asked, ['¿Abrir @demo_dos en esta computadora?']);
    assert.deepEqual(byHandle('demo_uno'), before);
    const me = byHandle('demo_dos');
    assert.equal(me.user_id, ctx.user.user_id);
    assert.notEqual(me.user_id, owner);
    assert.deepEqual([me.clinical_name, me.rank, me.is_program_admin, me.sala], ['demo_dos en Nube', 'R1', 0, 'Sala 1']);
    assert.equal(readRpcSettings().clinicalUserId, me.user_id);
    assert.equal(readRpcSettings().clinicalUsername, 'demo_dos');
    nube.online = false;
    ctx.user = null;
    await launch();
    assert.equal(ctx.user.user_id, me.user_id, 'a restart opens the same user');
  });

  it('the Nube @usuario is already in this database: that user opens with its own name and rank', async () => {
    // A computer whose first user was already that person.
    store.set('rpc-settings', JSON.stringify({ ...readRpcSettings(), clinicalStaleDeviceUserId: '' }));
    const id = addUser('demo_dos', 'Dos Demo');
    const team = A.createTeam(db, { name: 'Del uno', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: owner }).team_id;
    A.addTeamMember(db, team, owner, { subAreaFraction: 'A1' });
    const teams = () => [db.prepare('SELECT team_id, created_by, leader_user_id FROM teams').all(), db.prepare('SELECT team_id, user_id FROM team_membership').all()];
    const before = [users(), teams()];
    nubeLogin('demo_dos');
    assert.equal(await change('demo_dos'), 'opened');
    assert.equal(ctx.user.user_id, id);
    assert.deepEqual([users(), teams()], before, 'the teams of the open person stay with that person');
  });

  it('a third @usuario, a «Cancelar», or no answer from Nube: nothing changes', async () => {
    const before = users();
    nubeLogin('demo_dos');
    assert.equal(await change('demo_tres'), false);
    assert.equal(await change('demo_dos', 'cancel'), false);
    nube.online = false;
    assert.equal(await change('demo_dos'), false);
    assert.deepEqual(users(), before);
    assert.equal(ctx.user.user_id, owner);
    assert.equal(readRpcSettings().clinicalUsername, 'demo_uno');
  });

  it('my own @usuario: a rename still works with my own Nube session, and signed out', async () => {
    nubeLogin('demo_uno');
    assert.equal(await change('demo_uno_b'), true);
    assert.equal(byHandle('demo_uno_b').user_id, owner);
    setCloudSyncToken('');
    nube.online = false;
    assert.equal(await change('demo_uno_c'), true);
    assert.equal(byHandle('demo_uno_c').user_id, owner);
  });

  it('Nube says the new @usuario is taken: this computer goes back to the old one', async () => {
    nubeLogin('demo_uno');
    nube.accounts.demo_tres = 'otra-clave-123';
    assert.equal(await change('demo_tres'), true);
    assert.equal(await renameNubeUsername('demo_tres', 'demo_uno'), false);
    assert.equal(byHandle('demo_uno').user_id, owner);
    assert.deepEqual([ctx.user.username, readRpcSettings().clinicalUsername], ['demo_uno', 'demo_uno']);
    assert.equal(await change('demo_uno_b'), true);
    assert.equal(await renameNubeUsername('demo_uno_b', 'demo_uno'), true);
    assert.equal(byHandle('demo_uno_b').user_id, owner);
  });
});
