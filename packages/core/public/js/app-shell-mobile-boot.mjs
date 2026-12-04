/**
 * Mobile web boot — cloud-mobile only (ward LAN mobile retired in 8.0.5).
 */
import { initCloudMobileBoot } from './features/cloud-mobile/boot.mjs';

export async function initMobileWebBoot() {
  await initCloudMobileBoot();
}
