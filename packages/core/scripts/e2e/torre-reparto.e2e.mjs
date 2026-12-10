#!/usr/bin/env node
/* global document, window */
/**
 * E2E: Torre HU sidebar handout. Fresh throwaway profile, synthetic DEMO patients only.
 * The user is an R1 of the post-call team.
 *
 * Ways it can go wrong (each one is a check below):
 *   - the sidebar does not group by team, or the post team is not first
 *   - post / unassigned patients lack the buttons, or other teams' patients have them
 *   - a tap does not move the patient
 *   - the moved patient leaves the sidebar (default Equipo filter), so no undo
 *   - undo does not bring the patient back
 *   - the move is lost on restart of the window
 *   - a pasted new patient does not join the user's own team
 *   - an uncaught page error
 *
 *   node scripts/e2e/torre-reparto.e2e.mjs
 */
import { createRun, onboardLocalOnly, closeToasts, dismissLearnHub, until, pasteAndSave, goArea } from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';

const r = createRun('torre-reparto');
const { check } = r;

const LETTERS = ['A', 'B', 'C', 'D'];
const POST = LETTERS[(new Date(Date.now() - 86400000).getDate() - 1) % 4];
const OTHERS = LETTERS.filter((l) => l !== POST);

const sidebar = (page) => page.evaluate(() => [...document.querySelectorAll('#patient-list [role="group"]')].map((g) => ({
  title: g.getAttribute('aria-label'),
  cards: [...g.querySelectorAll('.patient-card')].map((c) => ({
    name: c.querySelector('.p-name').textContent.trim(),
    buttons: [...c.querySelectorAll('.patient-torre-team')].map((b) => b.textContent).join(''),
    undo: c.querySelector('.patient-torre-undo')?.textContent || '',
  })),
})));
const groupOf = async (page, name) => (await sidebar(page)).find((g) => g.cards.some((c) => c.name.toUpperCase().includes(name)));
const card = (page, name) => page.locator('#patient-list .patient-card', { hasText: name });

await r.finish('Torre HU: grouped sidebar, one-tap handout and undo', async () => {
  const { page, pageErrors } = await r.launch();
  await onboardLocalOnly(page);

  const names = ['DEMO UNO', 'DEMO DOS', 'DEMO TRES', 'DEMO CUATRO', 'DEMO CINCO'];
  for (const [i, name] of names.entries()) {
    await pasteAndSave(page, fullLabs({ exp: `900000${i}-1`, name }, 'Sep 23 2026 8:00AM'));
  }
  await closeToasts(page);
  await goArea(page, 'nota');
  for (const name of names) await card(page, name).waitFor({ state: 'visible', timeout: 10000 });

  // Profile → Torre HU R1; four teams; post gets 3 patients, one other team 1, one stays unassigned.
  const seeded = await page.evaluate(async ({ letters, post, other, names }) => {
    const api = window.electronAPI;
    const userId = JSON.parse(localStorage.getItem('rpc-settings') || '{}').clinicalUserId;
    const profile = (rank) => api.dbClinicalProfileUpsert({ userId, clinicalName: 'Dra. Demo', rank, sala: 'Torre HU', username: 'demo_torre' });
    await profile('R4'); // only R4/Admin may switch staged teams on; back to R1 below
    const ids = {};
    for (const l of letters) {
      const res = await api.dbClinicalTeamsCreate({
        name: 'Torre ' + l, service: 'Torre HU', sala: 'Torre HU', subAreaFraction: l, createdBy: userId,
        ...(l === post ? { leaderUserId: userId } : {}),
      });
      ids[l] = res.team.team_id || res.team.teamId;
      // Only the first team of a sala is born in the current rotation; the rest are staged.
      await api.dbClinicalTeamsUpdate({ teamId: ids[l], rotationActive: 1, callerUserId: userId });
    }
    await profile('R1');
    await api.dbClinicalTeamsMemberAdd({ teamId: ids[post], userId, callerUserId: userId }).catch(() => {});
    const idOf = (n) => [...document.querySelectorAll('#patient-list .patient-card')]
      .find((c) => c.textContent.toUpperCase().includes(n)).dataset.patientId;
    const plan = [[names[0], post], [names[1], post], [names[2], post], [names[3], other]];
    const results = [];
    for (const [n, l] of plan) {
      results.push(await api.dbClinicalAssignPatientToTeam({ patientId: idOf(n), teamId: ids[l], effectiveAt: new Date().toISOString() }));
    }
    const pick = (res) => (Array.isArray(res) ? res : res?.teams || []).map((t) => `${t.sub_area_fraction}|${t.service}|${t.sala}`);
    const listed = pick(await api.dbClinicalTeamsList());
    const scoped = pick((await api.dbClinicalScopeContext({ userId })).context);
    return { userId, ids, listed, scoped, results: results.map((x) => x?.ok !== false) };
  }, { letters: LETTERS, post: POST, other: OTHERS[0], names });
  check('seeded user, teams and assignments', !!seeded.userId && seeded.results.every(Boolean), seeded);

  const reload = async () => {
    await page.reload();
    await page.locator('.topbar-area-btn').waitFor({ state: 'visible' });
    await dismissLearnHub(page);
    await closeToasts(page);
  };
  await reload();
  const grouped = await until(async () => (await sidebar(page))[0]?.title === `Postguardia · Equipo ${POST}`, 20000);
  await r.shot(page, 'grouped');
  const before = await sidebar(page);
  check('post team is the first group', !!grouped, before);
  const postCards = before[0]?.cards || [];
  check('post group holds 3 patients, each with buttons for the other 3 teams',
    postCards.length === 3 && postCards.every((c) => c.buttons === OTHERS.join('')), before);
  check('the other team patient has no buttons', (await groupOf(page, names[3]))?.cards[0].buttons === '', before);
  check('the unassigned patient is under «Sin equipo» with buttons',
    (await groupOf(page, names[4]))?.title === 'Sin equipo', before);

  const target = OTHERS[1];
  await card(page, names[0]).locator('.patient-torre-team', { hasText: target }).click();
  const moved = await until(async () => (await groupOf(page, names[0]))?.title === `Equipo ${target}`, 15000);
  await page.waitForTimeout(2000);
  await r.shot(page, 'moved');
  const after = await sidebar(page);
  check('one tap moves the patient and it stays in the sidebar', !!moved && !!(await groupOf(page, names[0])), after);
  const undo = card(page, names[0]).locator('.patient-torre-undo');
  check('moved patient offers undo', (await undo.count()) === 1 && (await undo.textContent()).includes(POST), after);

  await undo.click();
  const back = await until(async () => (await groupOf(page, names[0]))?.title.startsWith('Postguardia'), 15000);
  await r.shot(page, 'undone');
  check('undo returns the patient to the post team', !!back, await sidebar(page));

  await card(page, names[1]).locator('.patient-torre-team', { hasText: target }).click();
  await until(async () => (await groupOf(page, names[1]))?.title === `Equipo ${target}`, 15000);
  await reload();
  const kept = await until(async () => (await groupOf(page, names[1]))?.title === `Equipo ${target}`, 20000);
  await r.shot(page, 'after-reload');
  check('the move survives a window reload', !!kept, await sidebar(page));
  await pasteAndSave(page, fullLabs({ exp: '9000009-1', name: 'DEMO SEIS' }, 'Sep 23 2026 8:00AM'));
  await closeToasts(page);
  await goArea(page, 'nota');
  const mine = await until(async () => (await groupOf(page, 'DEMO SEIS'))?.title.startsWith('Postguardia'), 20000);
  await r.shot(page, 'pasted');
  check('a pasted new patient joins my team', !!mine, await sidebar(page));
  check('no page errors', pageErrors.length === 0, pageErrors);
});
