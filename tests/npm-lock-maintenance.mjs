import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const packageDir = process.env.RENOVATE_PACKAGE_DIR;
if (!packageDir) throw new Error("Set RENOVATE_PACKAGE_DIR to the Renovate package directory.");
const renovate = (path) => import(pathToFileURL(resolve(packageDir, "dist", path)));
const { init } = await renovate("logger/index.js");
await init();
const { init: initCache, set } = await renovate("util/cache/memory/index.js");
initCache();
const { resolveConfigPresets } = await renovate("config/presets/index.js");
const { applyPackageRules } = await renovate("util/package-rules/index.js");
const { getConfig } = await renovate("config/defaults.js");
const { getManagerConfig } = await renovate("config/index.js");
const { mergeChildConfig } = await renovate("config/utils.js");
const { branchifyUpgrades } = await renovate("workers/repository/updates/branchify.js");
const { computeInternalChecksStatus } = await renovate(
  "workers/repository/update/branch/status-checks.js",
);
const { calculatePackageManagerMinimumReleaseAgeMs } = await renovate(
  "util/minimum-release-age.js",
);
const reference = "github>adamcik/renovate-config";
for (const name of ["default", "application", "automerge", "npm-nix", "npm-lock-maintenance"]) {
  const config = JSON.parse(await readFile(`${name}.json`, "utf8"));
  set(`preset:${reference}${name === "default" ? "" : `:${name}`}`, config);
}
const { config } = await resolveConfigPresets({
  extends: [
    `${reference}:application`,
    `${reference}:automerge`,
    `${reference}:npm-lock-maintenance`,
  ],
});
assert.equal(config.minimumReleaseAge, "7 days");
assert.equal(config.internalChecksFilter, "strict");
assert.equal(
  config.npm.minimumReleaseAgePackageManagerSync,
  true,
  "Renovate requires manager scope, not packageRules",
);
assert.equal(
  config.minimumReleaseAgePackageManagerSync,
  undefined,
  "other managers keep their existing policy",
);
const managerConfig = getManagerConfig(mergeChildConfig(getConfig(), config), "npm");
const baseline = {
  manager: "npm",
  minimumReleaseAge: config.minimumReleaseAge,
  packageFile: "package.json",
  managerData: { npmLock: "package-lock.json" },
  isLockFileMaintenance: true,
  updateType: "lockFileMaintenance",
};
const status = async (upgrade) =>
  (await computeInternalChecksStatus({ upgrades: [upgrade] })).stabilityStatus;
assert.equal(
  await status(baseline),
  "yellow",
  "without sync the synthetic timestamp stays pending",
);
for (const directory of ["", "web/", "internal/controller/ui/"]) {
  const upgrade = await applyPackageRules({
    ...managerConfig,
    ...baseline,
    packageFile: `${directory}package.json`,
    managerData: { npmLock: `${directory}package-lock.json` },
  });
  assert.equal(upgrade.minimumReleaseAgePackageManagerSync, true);
  assert.equal(upgrade.automerge, false);
  assert.equal(upgrade.minimumReleaseAgeBehaviour, "timestamp-required", "no timestamp exception");
  assert.equal(
    await status(upgrade),
    "green",
    "native enforcement replaces the synthetic timestamp",
  );
  // A cached branch's previous pending status must be recomputed from its current upgrades.
  assert.equal(
    (await computeInternalChecksStatus({ stabilityStatus: "yellow", upgrades: [upgrade] }))
      .stabilityStatus,
    "green",
  );
  assert.equal(
    calculatePackageManagerMinimumReleaseAgeMs({
      config: upgrade,
      manager: "npm",
      packageFile: upgrade.packageFile,
      upgrades: [upgrade],
    }),
    7 * 86400000,
  );
  for (const [releaseTimestamp, expected] of [
    ["2000-01-01T00:00:00Z", "green"],
    ["2999-01-01T00:00:00Z", "yellow"],
    [undefined, "yellow"],
  ]) {
    assert.equal(
      await status({
        ...upgrade,
        isLockFileMaintenance: false,
        updateType: "patch",
        releaseTimestamp,
      }),
      expected,
    );
  }
  assert.equal(
    calculatePackageManagerMinimumReleaseAgeMs({
      config: upgrade,
      manager: "npm",
      packageFile: upgrade.packageFile,
      upgrades: [{ ...upgrade, isVulnerabilityAlert: true }],
    }),
    0,
    "security updates bypass the native cutoff",
  );
  assert.equal(
    await status({ ...upgrade, npmrc: "min-release-age=1\n", constraints: { npm: ">=11.10.0" } }),
    "yellow",
    "shorter native policy is not trusted",
  );
  assert.equal(
    await status({ ...upgrade, npmrc: "min-release-age=7\n", constraints: { npm: "10" } }),
    "yellow",
    "unsupported npm cannot enforce native min-release-age",
  );
  assert.equal(
    await status({ ...upgrade, npmrc: "min-release-age=7\n", constraints: { npm: ">=11.10.0" } }),
    "green",
  );
  const { branches } = await branchifyUpgrades(
    mergeChildConfig(mergeChildConfig(getConfig(), config), {
      errors: [],
      warnings: [],
      repoIsOnboarded: true,
      semanticCommits: "disabled",
    }),
    {
      npm: [
        {
          packageFile: upgrade.packageFile,
          managerData: upgrade.managerData,
          lockFiles: [upgrade.managerData.npmLock],
          deps: [],
        },
      ],
    },
  );
  const maintenance = branches.find((branch) => branch.isLockFileMaintenance);
  assert.ok(maintenance);
  assert.equal(
    maintenance.minimumReleaseAgePackageManagerSync,
    true,
    "real branch assembly retains manager-scoped sync",
  );
  assert.equal(maintenance.automerge, false);
}
for (const managerData of [
  { yarnLock: "yarn.lock" },
  { pnpmLockFile: "pnpm-lock.yaml" },
  { npmLock: "package-lock.json", yarnLock: "yarn.lock" },
]) {
  const upgrade = await applyPackageRules({ ...managerConfig, ...baseline, managerData });
  assert.equal(
    upgrade.minimumReleaseAgePackageManagerSync,
    true,
    "the npm manager also owns Yarn and pnpm",
  );
  assert.equal(upgrade.automerge, false);
}
const routine = await applyPackageRules({
  ...managerConfig,
  ...baseline,
  isLockFileMaintenance: false,
  updateType: "patch",
});
assert.equal(
  routine.minimumReleaseAgePackageManagerSync,
  true,
  "routine transitive resolution also uses the repository delay",
);
console.log(
  "npm maintenance policy: pending reproduction, root/nested locks, cached status recomputation, native constraints, routine ages and security exemptions passed.",
);
