/**
 * Mi perfil — its own window (person icon in the top bar): autosave and
 * Médico tratante picked from the Nube team.
 */
import { isMobileWeb } from "../mobile-web.mjs";
import { closeModalAnimated } from "../ui-motion.mjs";
import { loadSettings } from "./profile-load.mjs";
import { saveSettings } from "./profile-save.mjs";
import { clinicalSessionContext } from "../clinical-session-context.mjs";
import { filterJoinedTeams } from "./clinical-teams/shared.mjs";
import { readRpcSettings, isClinicalLocalOnlyMode } from "../clinical-settings.mjs";

const OTHER = "__otro__";
const RANK_ORDER = ["R4", "R3", "R2", "R1"];

export function openProfileModal() {
  if (isMobileWeb()) return;
  var modal = document.getElementById("profile-modal");
  if (!modal) return;
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  queueMicrotask(initPerfilPanel);
}

export function closeProfileModal() {
  closeModalAnimated(document.getElementById("profile-modal"));
}

export function toggleProfileSection() {
  var modal = document.getElementById("profile-modal");
  if (!modal) return;
  if (modal.classList.contains("open")) closeProfileModal();
  else openProfileModal();
}

export function syncProfileSectionVisibility() {
  /* No-op desde 3.0 */
}

export function openProfileFromHeader(ev) {
  if (ev) ev.preventDefault();
  openProfileModal();
}

/** People on your Nube team(s), residents first by rank. @returns {Array<{ name: string, rank: string }>} */
export function perfilTeamPeople(teams, user) {
  var seen = new Set();
  var people = [];
  filterJoinedTeams(teams || [], user || {}).forEach(function (team) {
    (team.members || []).forEach(function (m) {
      var name = String(m.clinical_name || "").trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      people.push({ name: name, rank: String(m.rank || "").trim() });
    });
  });
  return people.sort(function (a, b) {
    var ra = RANK_ORDER.indexOf(a.rank);
    var rb = RANK_ORDER.indexOf(b.rank);
    return (ra < 0 ? 9 : ra) - (rb < 0 ? 9 : rb) || a.name.localeCompare(b.name, "es");
  });
}

/** Options for Médico tratante: the team, the saved name if it is not on it, and «Otro…». @returns {Array<{ value: string, label: string }>} */
export function doctorOptionList(people, current) {
  var names = people.map(function (p) { return p.name; });
  var opts = people.map(function (p) {
    return { value: p.name, label: p.name + (p.rank ? " · " + p.rank : "") };
  });
  if (current && names.indexOf(current) === -1) opts.unshift({ value: current, label: current });
  // Nothing saved: show an empty pick, never a team member that is not stored.
  if (!current) opts.unshift({ value: "", label: people.length ? "Elige tu nombre" : "Sin equipo en Nube" });
  opts.push({ value: OTHER, label: "Otro…" });
  return opts;
}

async function syncDoctorPicker(root) {
  var pick = root.querySelector("[data-perfil-doctor-pick]");
  var input = document.getElementById("profile-doctor");
  if (!(pick instanceof HTMLSelectElement) || !(input instanceof HTMLInputElement)) return;
  var people = perfilTeamPeople(clinicalSessionContext.teams, clinicalSessionContext.user);
  var current = input.value.trim();
  (await import("./profile-modal-view.jsx")).drawDoctorOptions(pick, doctorOptionList(people, current));
  pick.value = current;
  input.hidden = pick.value !== OTHER;
}

/** Fill empty R4 / R2 / R1 slots from the team (you can still type over them). */
function fillCensoTeamFromNube() {
  var people = perfilTeamPeople(clinicalSessionContext.teams, clinicalSessionContext.user);
  var byRank = function (r) { return people.filter(function (p) { return p.rank === r; }).map(function (p) { return p.name; }); };
  var r1 = byRank("R1");
  var picks = { r4: byRank("R4")[0], r2: byRank("R2")[0] || byRank("R3")[0], r1a: r1[0], r1b: r1[1] };
  var filled = 0;
  Object.keys(picks).forEach(function (k) {
    var el = document.getElementById("settings-medico-" + k);
    if (el && !el.value.trim() && picks[k]) {
      el.value = picks[k];
      filled += 1;
    }
  });
  return filled;
}

function initialsOf(name) {
  var words = String(name || "").replace(/^(dra?|dr)\.?\s+/i, "").split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words[0].charAt(0) + (words.length > 1 ? words[words.length - 1].charAt(0) : "")).toUpperCase();
}

function val(id) {
  var el = document.getElementById(id);
  return el ? String(el.value || "").trim() : "";
}

/** Identity card, from what the form holds right now. */
export function renderPerfilIdentity(root) {
  var doctor = val("profile-doctor");
  var user = clinicalSessionContext.user || {};
  var st = readRpcSettings();
  // Same name as the Médico tratante pick: the saved one, else empty.
  var name = doctor || "Tu nombre";
  var setText = function (sel, text) {
    var el = root.querySelector(sel);
    if (el) el.textContent = text;
  };
  setText("[data-perfil-avatar]", initialsOf(name));
  setText("[data-perfil-name]", name);
  setText("[data-perfil-meta]", [user.username ? "@" + user.username : "", user.sala || st.clinicalSala || ""].filter(Boolean).join(" · "));
}

var autosaveTimer = null;

/** Save silently a moment after the last change; the chip says «Guardado». */
function scheduleAutosave(root) {
  var chip = root.querySelector("[data-perfil-saved]");
  if (chip) chip.textContent = "Guardando…";
  if (autosaveTimer) clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(function () {
    autosaveTimer = null;
    saveSettings({ silent: true });
    if (chip) chip.textContent = "Guardado";
  }, 500);
}

function onPerfilInput(root, ev) {
  var t = ev.target;
  if (!(t instanceof Element)) return;
  if (t.matches("[data-perfil-doctor-pick]")) {
    var input = document.getElementById("profile-doctor");
    if (input) {
      input.hidden = t.value !== OTHER;
      if (t.value !== OTHER) input.value = t.value;
      else input.focus();
    }
  }
  renderPerfilIdentity(root);
  if (t.matches("input[type=text], select") && !t.matches('[name="app-mode"]')) scheduleAutosave(root);
}

/** Sala, rango, @usuario and admin: the same form Cuenta used to host. */
async function mountPerfilClinicalForm(root) {
  var salaHost = root.querySelector("[data-perfil-sala-host]");
  var host = root.querySelector("[data-perfil-clinical-host]");
  if (!host || !salaHost) return;
  var deleg = await import("./clinical-teams/teams-roster-form-delegation.mjs");
  deleg.wireClinicalTeamsFormDelegation(root);
  var mod = await import("./clinical-teams/teams-roster-interactions.mjs");
  await mod.mountPerfilClinical(salaHost, host);
  await mod.mountPerfilEquipo(root.querySelector("[data-perfil-equipo-host]"));
}

/** Wire Mi perfil once, then refresh it every time it opens. */
export function initPerfilPanel() {
  var root = document.getElementById("profile-body");
  if (!root) return;
  // Local-only install: hide what needs Nube, show the «Nube apagada» row instead.
  root.classList.toggle("is-local-only", isClinicalLocalOnlyMode());
  loadSettings();
  if (!root.dataset.perfilWired) {
    root.dataset.perfilWired = "1";
    root.addEventListener("input", function (ev) { onPerfilInput(root, ev); });
    root.addEventListener("change", function (ev) { onPerfilInput(root, ev); });
    // Sala chip: set the hidden value, then save through the profile form.
    root.addEventListener("click", function (ev) {
      var chip = ev.target instanceof Element ? ev.target.closest("[data-perfil-sala]") : null;
      // Scoped: the Equipo panel can sit in the DOM with the same ids.
      var hidden = root.querySelector("#clinical-profile-sala");
      var form = root.querySelector("#clinical-profile-form");
      if (!chip || !(hidden instanceof HTMLInputElement) || !(form instanceof HTMLFormElement)) return;
      // Same chip is a real tap while «Confirma tu sala» is showing.
      if (hidden.value === chip.dataset.perfilSala && !root.querySelector("[data-perfil-sala-hint]")) return;
      hidden.value = chip.dataset.perfilSala;
      // Show the pick now: the save below waits on Nube and can take seconds.
      chip.parentElement.querySelectorAll("[data-perfil-sala]").forEach(function (c) {
        c.setAttribute("aria-pressed", String(c === chip));
      });
      var cur = chip.closest("details")?.querySelector(".settings-perfil-sala-current");
      if (cur) cur.textContent = chip.dataset.perfilSala;
      form.requestSubmit();
    });
    // A saved sala (or name) redraws the identity card.
    document.addEventListener("rpc-clinical-teams-changed", function () { renderPerfilIdentity(root); });
    // «toggle» does not bubble: listen in the capture phase.
    root.addEventListener("toggle", function (ev) {
      var el = ev.target;
      if (!(el instanceof HTMLDetailsElement) || !el.dataset.collapseKey) return;
      import("./clinical-teams/shared.mjs").then(function (m) {
        m.writeClinicalTeamsCollapseOpen(el.dataset.collapseKey, el.open);
      });
    }, true);
    root.querySelector("[data-perfil-fill-team]")?.addEventListener("click", function () {
      if (fillCensoTeamFromNube()) scheduleAutosave(root);
      renderPerfilIdentity(root);
    });
    // Censo PDF fields sit in Documentos but save with the profile.
    var docs = document.getElementById("settings-accordion-documents");
    docs?.addEventListener("change", function (ev) {
      if (ev.target instanceof Element && ev.target.closest("#profile-censo-sala, #profile-censo-fimi-label")) {
        saveSettings({ silent: true });
      }
    });
  }
  void mountPerfilClinicalForm(root);
  void syncDoctorPicker(root);
  renderPerfilIdentity(root);
  var chip = root.querySelector("[data-perfil-saved]");
  if (chip) chip.textContent = "Se guarda solo";
}
