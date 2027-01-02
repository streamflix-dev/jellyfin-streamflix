import { runBundleAndCssChecks } from './smoke/01-bundles-and-css.mjs';
import { runSessionAndGateChecks } from './smoke/02-sessions-and-gates.mjs';
import { runVmHubAndFeatureChecks } from './smoke/03-vm-hub-and-features.mjs';
import { runV1HardeningAndTransparencyChecks } from './smoke/04-v1-hardening-and-transparency.mjs';
import { runIssuesAndPolishChecks } from './smoke/05-issues-53-54-cast-and-polish.mjs';
import { runDiscoverySocialRegressionChecks } from './smoke/06-discovery-social-regressions.mjs';
import { runPasskeysAndWave1Checks } from './smoke/07-passkeys-and-wave1.mjs';
import { runIssues61To67Checks } from './smoke/08-issues-61-67.mjs';
import { runStaticRegressionGuards } from './smoke/09-static-regression-guards.mjs';
import { runMultiVersionPickerChecks } from './smoke/10-multi-version-picker.mjs';

runBundleAndCssChecks();
await runSessionAndGateChecks();
await runVmHubAndFeatureChecks();
await runV1HardeningAndTransparencyChecks();
await runIssuesAndPolishChecks();
runDiscoverySocialRegressionChecks();
runPasskeysAndWave1Checks();
runIssues61To67Checks();
runMultiVersionPickerChecks();
runStaticRegressionGuards();

console.log('ALL STREAMFLIX SMOKE CHECKS PASSED!');
