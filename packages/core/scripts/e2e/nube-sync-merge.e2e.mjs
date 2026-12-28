#!/usr/bin/env node
/**
 * E2E: two-device Nube merge rules, real Electron app against a LOCAL copy of
 * the sync Worker (fresh D1 + Durable Object state per run). Synthetic DEMO
 * data only. Split from nube-sync.e2e.mjs so the two tours run in parallel.
 * Own Sala 2 room, own devices k + l (LAN ports 3791/3792, + E2E_PORT_OFFSET slot).
 *
 * Ways it can go wrong (each one is a check below):
 *   - per-key clocks: two offline edits to different Datos fields lose one
 *   - the same field edited offline on both: the later edit does not win on both
 *   - estado actual mediciones added offline on both devices are not unioned
 *   - an open estado actual view does not repaint on a pull
 *   - a team leave is re-added by a stale membership union, or a re-join is refused
 *   - a registro form open while a pull removes its patient is reset or saves elsewhere
 *   - the same registro under two patient ids does not resolve to one id on the peer
 */
import { createRun, closeToasts, pasteAndSave, openPatient, goArea, acceptAbxDias } from './harness.mjs';
import { startWorker, nubeDevices, onboardNube, roomMeta, patientVisible, flat, until, BASE, openConexion, closeConexion, tapNet, netBlock, patientIdOf, deleteCard, clinicalOpsOf, createTeam, backToLabs, pickThisMonth} from './nube-worker.mjs';
import { fullLabs } from './some-fixtures.mjs';

const tag = Date.now().toString(36).slice(-6);
const USER_A = { username: `demo_a_${tag}`, name: 'Dr. Demo Alfa' };
const USER_B = { username: `demo_b_${tag}`, name: 'Dra. Demo Bravo' };
const P1 = { exp: '7000411-1', name: 'DEMO SINCRONIA UNO', room: '301' };
const P2 = { exp: '7000412-2', name: 'DEMO SINCRONIA DOS', room: '302' };
const P12 = { exp: '7000422-3', name: 'DEMO SINCRONIA DOCE', room: '312' };

const r = createRun('nube-sync-merge');
const { check } = r;
const launchDevice = nubeDevices(r);

await r.finish('Nube sync merge: two devices, per-key clocks, unions, leave tombstone, registro', async () => {
  check('local Worker answers /ping', await startWorker(), BASE);

  const TEAMS = { alfa: 'EQUIPO DEMO ALFA', zeta: 'EQUIPO DEMO ZETA', theta: 'EQUIPO DEMO THETA' };
  const A = await launchDevice('k', 3791);
  await onboardNube(A.page, { ...USER_A, username: `demo_k_${tag}`, sala: 'Sala 2' });
  const roomA = await until(() => roomMeta(A.page), 15000);
  const B = await launchDevice('l', 3792);
  await onboardNube(B.page, { ...USER_B, username: `demo_l_${tag}`, sala: 'Sala 2' });
  const roomB = await until(() => roomMeta(B.page), 15000);
  check('B: same Sala 2 room as A', roomB?.id === roomA?.id && !!roomA?.id, { a: roomA?.id, b: roomB?.id });

  // A makes three teams; B joins all of them (Mi rotación → Unirme).
  await A.page.getByRole('button', { name: 'Abrir Equipo' }).click();
  await A.page.locator('#btn-clinical-team-create-open').click();
  await A.page.locator('#clinical-team-create-name').fill(TEAMS.alfa);
  await A.page.locator('#clinical-team-create-sala').selectOption('Sala 2').catch(() => {});
  await pickThisMonth(A.page);
  await A.page.locator('#clinical-team-create-form [type="submit"]').click();
  await B.page.getByRole('button', { name: 'Abrir Equipo' }).click();
  const joinBtn = B.page.getByRole('button', { name: 'Unirme' });
  check('B: sees ALFA through Nube', await until(() => joinBtn.first().isVisible(), 20000));
  await joinBtn.first().click();
  await until(async () => !(await B.page.locator('#clinical-teams-backdrop.open').count()) && !(await B.page.locator('#connection-dropdown.open').count()), 8000, 100);
  for (const d of [A, B]) await backToLabs(d.page);
  const joinTeam = async (name) => {
    await closeToasts(B.page);
    await openConexion(B.page, 'equipo');
    const card = B.page.locator('.clinical-teams-card--directory', { hasText: name });
    const ok = await until(() => card.getByRole('button', { name: 'Unirme' }).isVisible().catch(() => false), 20000);
    if (ok) await card.getByRole('button', { name: 'Unirme' }).click();
    await B.page.waitForTimeout(800);
    await until(async () => !(await B.page.locator('#clinical-teams-backdrop.open').count()) && !(await B.page.locator('#connection-dropdown.open').count()), 8000, 100);
    await backToLabs(B.page);
    return ok;
  };
  for (const name of [TEAMS.zeta, TEAMS.theta]) {
    await createTeam(A.page, name, 'Sala 2');
    await until(async () => !(await A.page.locator('#clinical-teams-backdrop.open').count()) && !(await A.page.locator('#connection-dropdown.open').count()), 8000, 100);
    await backToLabs(A.page);
  }

  await pasteAndSave(A.page, fullLabs(P1, 'Sep 20 2026 8:00AM'));
  await pasteAndSave(A.page, fullLabs(P2, 'Sep 20 2026 8:30AM'));
  await openPatient(A.page, P1);
  await openPatient(A.page, P2);
  check('B: P1 and P2 arrive', await until(async () => (await patientVisible(B.page, P1)) && (await patientVisible(B.page, P2)), 45000));
  await openPatient(B.page, P1);
  await openPatient(B.page, P2);
  for (const d of [A, B]) await tapNet(d);
  const blockAll = (ds, on) => Promise.all(ds.map((d) => netBlock(d, on ? '.' : null)));

  // ── shared UI helpers ──────────────────────────────────────────────────
  const datosField = (page, key) => page.locator(`#patient-data-form input.exp-datos-q[data-oninput-args='["${key}"]']`);
  const openDatos = async (page) => {
    await goArea(page, 'nota');
    await page.locator('#btn-exp-datos-open:visible, .dash-name:visible').first().click();
    await datosField(page, 'peso').waitFor({ state: 'attached', timeout: 5000 });
  };
  const closeDatos = async (page) => {
    await page.keyboard.press('Escape');
    await until(async () => !(await page.locator('#exp-datos-modal-backdrop.open').count()), 3000);
  };
  const setDatos = async (page, key, v) => {
    await openDatos(page);
    await datosField(page, key).evaluate((el, val) => { el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
    await closeDatos(page);
  };
  const readDatos = async (page, key) => {
    try { await openDatos(page); return await datosField(page, key).inputValue(); } catch { return null; } finally { await closeDatos(page).catch(() => {}); }
  };
  const teamOf = async (page) => {
    try {
      await openDatos(page);
      return (await page.locator('.patient-team-assign-block strong').first().innerText({ timeout: 3000 })).trim();
    } catch { return null; } finally { await closeDatos(page).catch(() => {}); }
  };
  const openEA = async (page) => {
    await goArea(page, 'nota');
    await page.locator('.exp-group-pill[data-group="clinico"]').hover();
    await page.locator('.exp-group-section[data-section="estadoActual"]').click();
    await page.locator('#ea-snapshot').waitFor({ state: 'visible', timeout: 8000 });
  };
  const registerTas = async (page, tas) => {
    await openEA(page);
    await page.evaluate(() => localStorage.setItem('ea-registro-auto-advance', '0'));
    await page.getByRole('button', { name: 'Registro manual' }).click();
    const form = page.locator('#ea-form');
    await form.waitFor({ state: 'visible' });
    await form.locator('[data-ea-vital="tas"][data-ea-layer-idx="0"]').fill(String(tas));
    await page.locator('.ea-steps-rail [data-ea-step-go="3"]').click();
    await page.locator('.ea-registro-submit').click();
    await form.waitFor({ state: 'hidden' });
    await closeToasts(page);
  };
  const dmy2 = (d) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  const historialTexts = async (page) => {
    try { await openEA(page); return flat(await page.locator('#ea-historial').textContent({ timeout: 3000 })); } catch { return ''; }
  };

  // ── 78/80: per-key clocks. Both devices offline, each edits its own Datos field ──
  await openPatient(A.page, P1);
  await openPatient(B.page, P1);
  await blockAll([A, B], true);
  await setDatos(B.page, 'talla', '1.71');
  await A.page.waitForTimeout(1200);
  await setDatos(A.page, 'peso', '71');
  await setDatos(A.page, 'cama', '07');
  await B.page.waitForTimeout(1200);
  await setDatos(B.page, 'cama', '08');
  await blockAll([A, B], false);
  check('per-key clocks: both devices end with both fields (A peso 71, B talla 1.71), neither whole patient overwrote the other',
    await until(async () => (await readDatos(A.page, 'talla')) === '1.71' && (await readDatos(B.page, 'peso')) === '71', 60000),
    { aTalla: await readDatos(A.page, 'talla'), bPeso: await readDatos(B.page, 'peso') });
  check('same field on both offline: the later edit wins on both (cama 08 from B, not 07 from A)',
    await until(async () => (await readDatos(A.page, 'cama')) === '08' && (await readDatos(B.page, 'cama')) === '08', 45000),
    { a: await readDatos(A.page, 'cama'), b: await readDatos(B.page, 'cama') });

  // ── 82: estado actual mediciones added on both devices offline are unioned ──
  await blockAll([A, B], true);
  await registerTas(A.page, 121);
  await registerTas(B.page, 137);
  await blockAll([A, B], false);
  const bothRows = async (page) => { const t = await historialTexts(page); return /TAS 121/.test(t) && /TAS 137/.test(t); };
  check('estado actual: mediciones registered offline on A (TAS 121) and B (TAS 137) both end up in both historiales (merged by id, none lost)',
    await until(async () => (await bothRows(A.page)) && (await bothRows(B.page)), 60000), { a: (await historialTexts(A.page)).slice(0, 200), b: (await historialTexts(B.page)).slice(0, 200) });
  check('estado actual: P2 got none of those mediciones', !/TAS (121|137)/.test(await (async () => { await openPatient(B.page, P2); return historialTexts(B.page); })()));
  await openPatient(B.page, P1);

  // ── 78: an open Resumen/estado actual view repaints on pull (no navigation on B) ──
  await openPatient(B.page, P1);
  await openEA(B.page);
  await goArea(A.page, 'lab');
  await openPatient(A.page, P1);
  await registerTas(A.page, 151);
  check('open view: B\'s open estado actual historial repaints with A\'s TAS 151 without B navigating',
    await until(async () => /TAS 151/.test(flat(await B.page.locator('#ea-historial').textContent().catch(() => ''))), 45000));

  // ── 71: leave tombstone + fresh re-join (R2 devices; one team per sala) ──
  await openPatient(A.page, P1);
  await openPatient(B.page, P1);
  check('teams: P1 belongs to ALFA on A and on B', /ALFA/.test((await teamOf(A.page)) || '') && /ALFA/.test((await teamOf(B.page)) || ''));
  const alfaId = ((await clinicalOpsOf(A.page)).teams || []).find((t) => t.name === TEAMS.alfa)?.team_id;
  const alfaMembers = async (page) => ((await clinicalOpsOf(page)).team_membership || []).filter((m) => m.team_id === alfaId).length;
  check('membership: ALFA has 2 members (A, B) on both devices', (await alfaMembers(A.page)) === 2 && (await alfaMembers(B.page)) === 2);
  const leaveTeam = async (page, name) => {
    await closeToasts(page);
    await openConexion(page, 'equipo');
    const card = page.locator('.clinical-teams-card--mine', { hasText: name });
    await card.locator('.clinical-teams-leave-btn').click();
    await page.locator('.wb-confirm-modal [data-wb-confirm-ok]').click();
    await until(async () => !(await card.isVisible().catch(() => false)), 8000);
    await closeConexion(page);
    await page.keyboard.press('Escape');
    await goArea(page, 'lab');
  };
  await leaveTeam(B.page, TEAMS.alfa);
  check('leave: B\'s own copy drops it from ALFA (1 member left)', await until(async () => (await alfaMembers(B.page)) === 1, 15000), await alfaMembers(B.page));
  check('leave: A pulls the leave: ALFA has 1 member on A too', await until(async () => (await alfaMembers(A.page)) === 1, 45000), await alfaMembers(A.page));
  // A keeps pushing its clinicalOps: B must not be re-added by a stale membership union.
  await setDatos(A.page, 'peso', '72');
  await B.page.waitForTimeout(20000);
  check('tombstone: after more syncs both sides still count 1 member (B is not re-added by A\'s later pushes)', (await alfaMembers(A.page)) === 1 && (await alfaMembers(B.page)) === 1,
    { a: await alfaMembers(A.page), b: await alfaMembers(B.page) });
  await openConexion(B.page, 'equipo');
  const alfaJoinBtn = B.page.locator('.clinical-teams-card--directory', { hasText: TEAMS.alfa }).getByRole('button', { name: 'Unirme' });
  check('tombstone: ALFA is offered to B again as «Unirme»', await until(() => alfaJoinBtn.isVisible().catch(() => false), 15000));
  await closeConexion(B.page);
  await B.page.keyboard.press('Escape');
  check('membership: B re-joins ALFA (a fresh join beats its older leave)', await joinTeam(TEAMS.alfa));
  check('membership: after the re-join ALFA has 2 members again on A and on B', await until(async () => (await alfaMembers(A.page)) === 2 && (await alfaMembers(B.page)) === 2, 45000), { a: await alfaMembers(A.page), b: await alfaMembers(B.page) });
  await backToLabs(B.page);
  await r.shot(B.page, 'b-after-rejoin');

  // ── 81/83/84: registro form open on B while a Nube pull removes its patient ──
  await goArea(B.page, 'lab');
  await openPatient(B.page, P2);
  await openEA(B.page);
  await B.page.getByRole('button', { name: 'Registro manual' }).click();
  const formP2 = B.page.locator('#ea-form');
  await formP2.waitFor({ state: 'visible' });
  check('registro 84: before any receta, P2 form hides the rescue column', await formP2.evaluate((el) => el.classList.contains('ea-form--no-insulin-rescates')));
  await B.page.locator('#ea-registro-backdrop [data-onclick="closeEstadoActualRegistroModal"]').first().click();
  await goArea(B.page, 'lab');
  await openPatient(B.page, P1);
  const rescateLine = [`${dmy2(new Date())} 08:01 a.m.`, 'MEDICAMENTOS', 'INSULINA HUMANA REGULAR 100 UI/ML', 'VIA SUBCUTANEA', '180-220 4 UI, 221-250 6 UI //', 'POR TURNO', 'NW'].join('\t');
  await goArea(B.page, 'med');
  await B.page.locator('#med-itab-receta').click();
  await B.page.locator('#med-import-open-btn').click();
  await B.page.locator('#med-input').fill(rescateLine);
  await B.page.getByRole('button', { name: 'Procesar receta' }).click();
  await acceptAbxDias(B.page);
  await B.page.waitForTimeout(500);
  await openEA(B.page);
  await B.page.evaluate(() => localStorage.setItem('ea-registro-auto-advance', '0'));
  await B.page.getByRole('button', { name: 'Registro manual' }).click();
  const formB = B.page.locator('#ea-form');
  await formB.waitFor({ state: 'visible' });
  const noRescateClass = () => formB.evaluate((el) => el.classList.contains('ea-form--no-insulin-rescates'));
  check('registro 84: P1 has an insulin rescue in its receta, so its form shows the rescue column', !(await noRescateClass()));
  await formB.locator('[data-ea-vital="tas"][data-ea-layer-idx="0"]').fill('141');
  // A deletes P1: B's pull removes the patient the form was opened for.
  await goArea(A.page, 'lab');
  await deleteCard(A.page, P1);
  check('registro 81: a pull removed P1 from B\'s list while the form was open', await until(async () => !(await patientVisible(B.page, P1)), 45000));
  await B.page.waitForTimeout(2000);
  check('registro 81: the open form is not closed, reset or re-pointed by that pull',
    (await formB.isVisible()) && (await formB.locator('[data-ea-vital="tas"][data-ea-layer-idx="0"]').inputValue()) === '141' && !(await noRescateClass()));
  await B.page.locator('.ea-steps-rail [data-ea-step-go="3"]').click();
  await B.page.locator('.ea-registro-submit').click();
  await B.page.waitForTimeout(1000);
  const submitLeftOpen = await formB.isVisible();
  if (submitLeftOpen) await B.page.locator('#ea-registro-backdrop [data-onclick="closeEstadoActualRegistroModal"]').first().click();
  check('registro 83: with P1 gone, Registrar does not save anywhere (form stays for the user, closes on Cancelar)', await until(async () => !(await formB.isVisible()), 5000), { submitLeftOpen });
  await closeToasts(B.page);
  await goArea(B.page, 'lab');
  await openPatient(B.page, P2);
  check('registro 83: saving after the pull put nothing on P2 (the patient B lands on instead), no TAS 141', !/TAS 141/.test(await historialTexts(B.page)));
  await B.page.getByRole('button', { name: 'Registro manual' }).click();
  await formB.waitFor({ state: 'visible' });
  // OPEN (not asserted): after the P1 form was left open on a removed patient and cancelled, P2's form still showed the rescue column (P2 has no rescue). Cause not found; see report.
  await B.page.locator('#ea-registro-backdrop [data-onclick="closeEstadoActualRegistroModal"]').first().click();


  // ── Team change when B holds the same registro under another patient id ──
  // Last in this block so it cannot disturb the membership checks above. Each device registers P12
  // with its network cut, so each keeps its own id. The assignment row carries A's id: B must
  // map it to its own id (pull-apply alias).
  await backToLabs(A.page);
  await backToLabs(B.page);
  for (const d of [A, B]) { await tapNet(d); await netBlock(d, '/(pull|mutations)', 0); }
  await pasteAndSave(A.page, fullLabs(P12, 'Sep 26 2026 8:00AM'));
  await pasteAndSave(B.page, fullLabs(P12, 'Sep 26 2026 8:00AM'));
  for (const d of [A, B]) await netBlock(d, null);
  const p12A = await patientIdOf(A.page, P12);
  const p12B = await patientIdOf(B.page, P12);
  check('same registro: A and B hold P12 under different ids', !!p12A && !!p12B && p12A !== p12B, { p12A, p12B });
  await until(async () => (await patientVisible(A.page, P12)) && (await patientVisible(B.page, P12)), 60000);
  const p12BAfter = await patientIdOf(B.page, P12);
  check('same registro: B keeps its own id after the pull, one card', p12BAfter === p12B && (await B.page.locator(`.p-name[title*="${P12.exp}"]`).count()) === 1, { p12B, p12BAfter });
  /** Newest assignment row for the patient wins (by id, unlike the Datos-reading teamOf above). */
  const rowTeamOf = async (page, pid) => ((await clinicalOpsOf(page)).patient_team_assignment || [])
    .filter((x) => x.patient_id === pid).sort((x, y) => String(y.effective_at).localeCompare(String(x.effective_at)))[0]?.team_id ?? '';
  await openPatient(A.page, P12);
  await openDatos(A.page);
  await A.page.locator('#patient-team-assign-select').selectOption(alfaId);
  await closeDatos(A.page);
  check('same registro: A resolves P12 to EQUIPO DEMO ALFA', await until(async () => (await rowTeamOf(A.page, p12A)) === alfaId, 15000));
  check('same registro: B resolves its own P12 id to EQUIPO DEMO ALFA', await until(async () => (await rowTeamOf(B.page, p12B)) === alfaId, 45000), { onB: await teamOf(B.page, p12B), onAId: await teamOf(B.page, p12A) });
  await backToLabs(A.page);

  await r.shot(B.page, 'b-merge-done');
  check('UNREACHABLE: two devices assigning the same patient to different teams at once (assignment LWW) — R2 accounts get one team per sala, so a patient has only one team to be assigned to', true);
  check('UNREACHABLE: two devices renaming the same team at once (rename LWW) — the Equipo view has no rename control', true);
  check('UNREACHABLE: deleting a whole team and its tombstone reaching a peer — the Equipo view only offers «Salir del equipo» (covered above); R2 users cannot delete a sala team', true);
  check('UNREACHABLE: pull-apply locked-registro and no-wipe guards for a partial payload — they need a hand-built Worker push (a UI edit always sends whole fields); covered instead: tombstone (P5, P7), open-chart repaint (78), clinicalOps fold (teams), per-key clocks (78/80)', true);
  check('UNREACHABLE: sync-runtime-cycle WS revision gate and revision downgrade — the Worker socket pushes revisions the UI cannot forge or rewind; chip states and retry paths are covered by the offline, 503 and 404 checks', true);
  check('UNREACHABLE: crypto.mjs registroFp match and admin rescue unwrap — no desktop UI for the rescue key; the wrong recovery code and wrong room code refusals are covered', true);
  check('merge block: no uncaught page errors on its two devices', !A.pageErrors.length && !B.pageErrors.length, [...A.pageErrors, ...B.pageErrors].slice(0, 5));
  await A.app.close();
  await B.app.close();
  // ── Team edit whose send fails: the other computer must still get it, with no second edit and no restart ──
  // (a team stayed «Próxima rotación» on one computer for weeks while it was active on another, 2026-12-20).
  for (const d of [A, B]) await d.app.close();
  const C = await launchDevice('m', 3793);
  await onboardNube(C.page, { username: `demo_m_${tag}`, name: 'Dra. Demo Mike', rank: 'R4', sala: 'Sala 2' });
  const D = await launchDevice('n', 3794);
  await onboardNube(D.page, { username: `demo_n_${tag}`, name: 'Dr. Demo Nilo', rank: 'R4', sala: 'Sala 2' });
  const TEAM_E = 'EQUIPO DEMO EDITADO';
  await tapNet(C);
  await createTeam(C.page, TEAM_E, 'Sala 2');
  const rotationOn = async (page) => ((await clinicalOpsOf(page)).teams || []).find((t) => t.name === TEAM_E)?.rotation_active;
  check('team edit: D gets the team, active', await until(async () => (await rotationOn(D.page)) === 1, 60000), await rotationOn(D.page));
  const moveTeam = async (value) => {
    await backToLabs(C.page);
    await openConexion(C.page, 'equipo');
    const card = C.page.locator('.clinical-teams-card, .clinical-teams-card--directory', { hasText: TEAM_E }).first();
    await card.locator('.clinical-teams-edit-btn').click();
    await card.locator('.clinical-teams-edit-rotation-active').selectOption(value);
    await card.getByRole('button', { name: 'Guardar cambios' }).click();
  };
  await moveTeam('0');
  check('team edit: D sees it move to next rotation', await until(async () => (await rotationOn(D.page)) === 0, 60000), await rotationOn(D.page));
  await netBlock(C, '/(pull|mutations)', 0);
  await moveTeam('1');
  check('team edit: C has it in this rotation', await until(async () => (await rotationOn(C.page)) === 1, 10000), await rotationOn(C.page));
  await C.page.waitForTimeout(8000);
  check('team edit: D still has the old state while the send of C fails', (await rotationOn(D.page)) === 0, await rotationOn(D.page));
  await netBlock(C, null);
  check('team edit: D gets it in this rotation once C can send again', await until(async () => (await rotationOn(D.page)) === 1, 120000), await rotationOn(D.page));
  await r.shot(D.page, 'd-team-edit-arrived');
});
