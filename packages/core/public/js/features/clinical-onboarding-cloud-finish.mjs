/**
 * Nube register when the sala is cloud, then the local profile (`saveLocal`).
 * Nube goes first: a refused sign-in leaves no local user behind.
 */
import { isCloudSala } from './cloud-sync/sala-allowlist.mjs';
import { registerCloudDuringOnboarding } from './cloud-sync/register-during-onboarding.mjs';
import {
  clearCloudSalaUpgradePending,
  isCloudSalaUpgradePending,
} from './cloud-sync/cloud-sala-upgrade.mjs';
import { readOnboardingNubeFields } from './clinical-onboarding-nube.mjs';

/**
 * @param {{
 *   username: string,
 *   name: string,
 *   sala: string,
 *   toast: (msg: string, kind?: string) => void,
 *   showError: (msg: string) => void,
 *   saveLocal?: () => Promise<void>, // throws a Spanish message when it cannot save
 * }} ctx
 * @returns {Promise<boolean>}
 */
export async function finishOnboardingCloud(ctx) {
  const sala = ctx.sala;
  const needsCloud = isCloudSala(sala) || isCloudSalaUpgradePending();
  if (needsCloud && isCloudSala(sala)) {
    const { password, mode } = readOnboardingNubeFields();
    const statusEl = document.getElementById('onboard-nube-status');
    const setStatus = (t) => {
      if (statusEl) statusEl.textContent = t;
    };
    const out = await registerCloudDuringOnboarding({
      mode,
      username: ctx.username,
      displayName: ctx.name,
      sala,
      password,
      // Desktop onboarding is personal-device by default (same as Recuérdame).
      remember: true,
      toast: ctx.toast,
      setStatus,
      saveLocal: ctx.saveLocal,
    });
    if (!out.ok) {
      ctx.showError(out.error || 'No se pudo conectar Nube.');
      return false;
    }
  } else if (ctx.saveLocal) {
    await ctx.saveLocal();
  }

  clearCloudSalaUpgradePending();
  return true;
}
