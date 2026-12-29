import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const packageDir = process.env.RENOVATE_PACKAGE_DIR;
if (!packageDir) {
  throw new Error("Set RENOVATE_PACKAGE_DIR to the Renovate package directory.");
}

const renovate = (path) => import(pathToFileURL(resolve(packageDir, "dist", path)));
const pkg = JSON.parse(await readFile(resolve(packageDir, "package.json"), "utf8"));
const { init: initLogger } = await renovate("logger/index.js");
await initLogger();

const { getConfig } = await renovate("config/defaults.js");
const { GlobalConfig } = await renovate("config/global.js");
const { massageConfig } = await renovate("config/massage.js");
const { mergeChildConfig } = await renovate("config/utils.js");
const { resolveConfigPresets } = await renovate("config/presets/index.js");
const { detectVulnerabilityAlerts } = await renovate("workers/repository/init/vulnerability.js");
const { Vulnerabilities } = await renovate("workers/repository/process/vulnerabilities.js");
const { branchifyUpgrades } = await renovate("workers/repository/updates/branchify.js");
const { setStability } = await renovate("workers/repository/update/branch/status-checks.js");
const { checkMinimumReleaseAge } = await renovate("util/minimum-release-age.js");
const { default: platformApis } = await renovate("modules/platform/api.js");
const { setPlatformApi } = await renovate("modules/platform/index.js");

const defaultConfig = JSON.parse(await readFile("default.json", "utf8"));
const resolvedDefault = massageConfig((await resolveConfigPresets(defaultConfig)).config);
const automergeConfig = JSON.parse(await readFile("automerge.json", "utf8"));
const targetManagers = ["gomod", "npm", "pep621", "cargo"];
const dependencyPrefixes = { gomod: "example.com/go", npm: "npm", pep621: "python", cargo: "rust" };
const securityDeps = {
  gomod: ["example.com/go-security-major", "example.com/go-security-patch"],
  npm: ["npm-security-major", "npm-security-patch"],
  pep621: ["python-security-major", "python-security-patch"],
  cargo: ["rust-security-major", "rust-security-patch"],
};

function update(
  depName,
  updateType,
  newVersion,
  { currentVersion = "1.0.0", datasource, sourceUrl, versioning = "semver" } = {},
) {
  const [newMajor, newMinor] = newVersion.split(".").map(Number);
  return {
    depName,
    packageName: depName,
    depType: "require",
    datasource: datasource ?? (versioning === "pep440" ? "pypi" : "npm"),
    versioning,
    currentValue: currentVersion,
    currentVersion,
    sourceUrl,
    updates: [{ updateType, newValue: newVersion, newVersion, newMajor, newMinor }],
  };
}

function manifest(manager, packageFile, deps, lockFiles = []) {
  return {
    packageFile,
    deps,
    ...(manager === "npm" ? { managerData: { npmLock: lockFiles[0] } } : {}),
    ...(manager === "gomod" ? {} : { lockFiles }),
  };
}

function targetDeps(manager) {
  const options =
    manager === "gomod"
      ? { datasource: "go" }
      : manager === "pep621"
        ? { versioning: "pep440" }
        : manager === "cargo"
          ? { datasource: "crate" }
          : {};
  const prefix = dependencyPrefixes[manager];
  return [
    update(`${prefix}-security-patch`, "patch", "1.0.1", options),
    update(`${prefix}-security-major`, "major", "2.0.0", options),
    update(`${prefix}-patch`, "patch", "1.0.1", options),
    update(`${prefix}-minor`, "minor", "1.1.0", options),
    update(`${prefix}-prestable-patch`, "patch", "0.2.1", {
      ...options,
      currentVersion: "0.2.0",
    }),
    update(`${prefix}-prestable-minor`, "minor", "0.3.0", {
      ...options,
      currentVersion: "0.2.0",
    }),
    update(`${prefix}-major`, "major", "2.0.0", options),
  ];
}

const files = {
  cargo: ["Cargo.toml", "crates/cli/Cargo.toml"].map((packageFile) =>
    manifest("cargo", packageFile, targetDeps("cargo"), ["Cargo.lock"]),
  ),
  gomod: ["go.mod", "foo/bar/go.mod", "foobar/go.mod"].map((packageFile) =>
    manifest("gomod", packageFile, targetDeps("gomod")),
  ),
  npm: [
    manifest(
      "npm",
      "package.json",
      [
        ...targetDeps("npm"),
        update("react", "major", "19.0.0", {
          currentVersion: "18.3.0",
          sourceUrl: "https://github.com/facebook/react",
        }),
        update("react-dom", "major", "19.0.0", {
          currentVersion: "18.3.0",
          sourceUrl: "https://github.com/facebook/react",
        }),
      ],
      ["package-lock.json"],
    ),
    manifest(
      "npm",
      "apps/web/package.json",
      [
        ...targetDeps("npm"),
        update("react", "major", "19.0.0", {
          currentVersion: "18.3.0",
          sourceUrl: "https://github.com/facebook/react",
        }),
        update("react-dom", "major", "19.0.0", {
          currentVersion: "18.3.0",
          sourceUrl: "https://github.com/facebook/react",
        }),
      ],
      ["package-lock.json"],
    ),
  ],
  pep621: [
    manifest(
      "pep621",
      "pyproject.toml",
      [
        ...targetDeps("pep621"),
        update("pydantic", "major", "2.0.0", { versioning: "pep440" }),
        update("pydantic-settings", "major", "2.0.0", { versioning: "pep440" }),
        update("opentelemetry-api", "major", "2.0.0", {
          currentVersion: "1.28.0",
          sourceUrl: "https://github.com/open-telemetry/opentelemetry-python",
          versioning: "pep440",
        }),
        update("opentelemetry-sdk", "major", "2.0.0", {
          currentVersion: "1.28.0",
          sourceUrl: "https://github.com/open-telemetry/opentelemetry-python",
          versioning: "pep440",
        }),
        update("opentelemetry-exporter-otlp", "major", "2.0.0", {
          currentVersion: "1.28.0",
          sourceUrl: "https://github.com/open-telemetry/opentelemetry-python",
          versioning: "pep440",
        }),
        update("opentelemetry-instrumentation", "major", "1.0.0", {
          currentVersion: "0.49b0",
          sourceUrl: "https://github.com/open-telemetry/opentelemetry-python-contrib",
          versioning: "pep440",
        }),
        update("opentelemetry-instrumentation-requests", "minor", "0.50b0", {
          currentVersion: "0.49b0",
          sourceUrl: "https://github.com/open-telemetry/opentelemetry-python-contrib",
          versioning: "pep440",
        }),
      ],
      ["uv.lock"],
    ),
    manifest("pep621", "tools/pyproject.toml", targetDeps("pep621"), ["uv.lock"]),
  ],
  dockerfile: [
    manifest("dockerfile", "Dockerfile", [
      update("node", "digest", "1.0.1", { datasource: "docker" }),
    ]),
  ],
  pip_requirements: [
    manifest("pip_requirements", "requirements.txt", [
      update("control-security", "patch", "1.0.1", { versioning: "pep440" }),
    ]),
  ],
};

const securityNames = new Set([...Object.values(securityDeps).flat(), "control-security"]);
const ecosystem = (name) =>
  name.startsWith("example.com/")
    ? "go"
    : name.startsWith("python-") || name === "control-security"
      ? "pip"
      : name.startsWith("rust-")
        ? "rust"
        : "npm";
const fixedVersion = (name) => (name.endsWith("-major") ? "2.0.0" : "1.0.1");
const githubAlerts = [...securityNames].map((name) => ({
  security_vulnerability: {
    package: { ecosystem: ecosystem(name), name },
    first_patched_version: { identifier: fixedVersion(name) },
    severity: "high",
  },
  security_advisory: {
    identifiers: [],
    summary: "Fixture",
    description: "Fixture",
    severity: "high",
    references: [],
  },
}));

platformApis.set("github", {
  ...platformApis.get("github"),
  getVulnerabilityAlerts: async () => structuredClone(githubAlerts),
});
setPlatformApi("github");
const osv = new Vulnerabilities({
  getVulnerabilities: async (ecosystem, name) =>
    securityNames.has(name)
      ? [
          {
            id: "GHSA-fixture",
            summary: "Fixture",
            details: "Fixture",
            affected: [
              {
                package: { ecosystem, name },
                ranges: [
                  {
                    type: "SEMVER",
                    events: [{ introduced: "0" }, { fixed: fixedVersion(name) }],
                  },
                ],
              },
            ],
          },
        ]
      : [],
});

function config(policy = resolvedDefault, overrides = {}) {
  return mergeChildConfig(mergeChildConfig(getConfig(), policy), {
    errors: [],
    warnings: [],
    repoIsOnboarded: true,
    semanticCommits: "disabled",
    lockFileMaintenance: { enabled: false },
    minimumGroupSize: 3,
    ...overrides,
  });
}

async function branches(source, renovateConfig, packageFiles = files) {
  let configured = renovateConfig;
  if (source !== "osv") configured = await detectVulnerabilityAlerts(configured);
  if (source !== "github") {
    await osv.appendVulnerabilityPackageRules(configured, structuredClone(packageFiles));
  }
  return (await branchifyUpgrades(configured, structuredClone(packageFiles))).branches;
}

function matching(all, manager, packageFile, vulnerability) {
  return all.filter(
    (branch) =>
      branch.manager === manager &&
      Boolean(branch.isVulnerabilityAlert) === vulnerability &&
      branch.upgrades.some((upgrade) => upgrade.packageFile === packageFile),
  );
}

function branchWith(all, depName) {
  const branch = all.find((candidate) =>
    candidate.upgrades.some((upgrade) => upgrade.depName === depName),
  );
  assert.ok(branch, `branch containing ${depName}`);
  return branch;
}

function depNames(branch) {
  return branch.upgrades.map((upgrade) => upgrade.depName).sort();
}

function packageFiles(branch) {
  return [...new Set(branch.upgrades.map((upgrade) => upgrade.packageFile))].sort();
}

for (const manager of targetManagers) {
  assert.equal(resolvedDefault[manager].additionalBranchPrefix, "{{{packageFile}}}-");
  assert.equal(resolvedDefault[manager].separateMinorPatch, false);
}

for (const source of ["github", "osv", "both"]) {
  const all = await branches(source, config());
  for (const manager of targetManagers) {
    const prefix = dependencyPrefixes[manager];
    for (const { packageFile } of files[manager]) {
      const routine = matching(all, manager, packageFile, false).find((branch) =>
        depNames(branch).includes(`${prefix}-patch`),
      );
      assert.ok(routine, `${source}: ${manager} routine branch for ${packageFile}`);
      assert.deepEqual(packageFiles(routine), [packageFile]);
      assert.ok(routine.branchName.includes(`${manager}-dependencies`));
      assert.deepEqual(
        depNames(routine).filter(
          (name) => name === `${prefix}-patch` || name === `${prefix}-minor`,
        ),
        [`${prefix}-minor`, `${prefix}-patch`],
      );
      assert.ok(!depNames(routine).includes(`${prefix}-major`));

      const security = matching(all, manager, packageFile, true);
      assert.equal(security.length, 1, `${source}: one ${manager} security branch per manifest`);
      assert.deepEqual(packageFiles(security[0]), [packageFile]);
      assert.deepEqual(depNames(security[0]), securityDeps[manager]);
      assert.ok(security[0].branchName.includes(`${manager}-security`));
      assert.equal(security[0].minimumGroupSize, 1);
      assert.equal(security[0].minimumReleaseAge, null);
      assert.deepEqual(security[0].schedule, []);
      assert.equal(security[0].prCreation, "immediate");
      assert.equal(security[0].dependencyDashboardApproval, false);
      assert.equal(security[0].automerge, false);
      assert.ok(depNames(routine).every((name) => !depNames(security[0]).includes(name)));
    }
  }
}

const defaultBranches = await branches("github", config());
assert.equal(
  new Set(
    files.gomod.map(
      ({ packageFile }) =>
        matching(defaultBranches, "gomod", packageFile, false).find((branch) =>
          depNames(branch).includes("example.com/go-patch"),
        ).branchName,
    ),
  ).size,
  files.gomod.length,
  "root, nested, and colliding Go module paths have distinct routine branches",
);
assert.notEqual(
  branchWith(defaultBranches, "npm-patch").branchName,
  matching(defaultBranches, "npm", "apps/web/package.json", false).find((branch) =>
    depNames(branch).includes("npm-patch"),
  ).branchName,
  "npmLock metadata does not discover an npm workspace",
);

for (const source of ["github", "osv", "both"]) {
  const workspaceBranches = await branches(
    source,
    config(resolvedDefault, {
      npm: { additionalBranchPrefix: "web/" },
      pep621: { additionalBranchPrefix: "web/" },
      cargo: { additionalBranchPrefix: "rust/" },
    }),
  );
  for (const [manager, depName] of [
    ["npm", "npm-patch"],
    ["pep621", "python-patch"],
    ["cargo", "rust-patch"],
  ]) {
    const routine = branchWith(workspaceBranches, depName);
    const security = branchWith(workspaceBranches, `${depName.slice(0, -5)}security-patch`);
    assert.equal(routine.upgrades.filter((upgrade) => upgrade.depName === depName).length, 2);
    assert.deepEqual(
      depNames(security),
      securityDeps[manager].flatMap((name) => [name, name]),
    );
  }
  assert.equal(
    branchWith(workspaceBranches, "react").upgrades.filter((upgrade) => upgrade.depName === "react")
      .length,
    2,
    `${source}: static npm workspace prefix preserves coupled React majors`,
  );
}

const singleSecurityFiles = {
  npm: [
    manifest(
      "npm",
      "single/package.json",
      [update("npm-security-patch", "patch", "1.0.1")],
      ["package-lock.json"],
    ),
  ],
};
for (const source of ["github", "osv", "both"]) {
  const single = matching(
    await branches(source, config(), singleSecurityFiles),
    "npm",
    "single/package.json",
    true,
  );
  assert.equal(single.length, 1, `${source}: a single security fix creates a branch`);
  assert.equal(single[0].minimumGroupSize, 1);
  assert.equal(single[0].prCreation, "immediate");
}

const react = branchWith(defaultBranches, "react");
assert.ok(depNames(react).includes("react-dom"), "inherited React major family remains grouped");
assert.deepEqual(packageFiles(react), ["package.json"]);
const otelCore = branchWith(defaultBranches, "opentelemetry-api");
assert.deepEqual(depNames(otelCore), [
  "opentelemetry-api",
  "opentelemetry-exporter-otlp",
  "opentelemetry-instrumentation",
  "opentelemetry-sdk",
]);
assert.equal(
  otelCore.branchName,
  branchWith(defaultBranches, "opentelemetry-instrumentation").branchName,
  "OpenTelemetry major updates share their family despite independent core and instrumentation versions",
);
const otelContribRoutine = branchWith(defaultBranches, "opentelemetry-instrumentation-requests");
assert.ok(
  !depNames(otelContribRoutine).includes("python-minor"),
  "OpenTelemetry beta updates stay in their family rather than the generic Python group",
);
assert.equal(
  branchWith(defaultBranches, "pydantic").branchName,
  branchWith(defaultBranches, "pydantic-settings").branchName,
  "Pydantic and its settings integration share a family group",
);

const caddy = await branches(
  "github",
  config(resolvedDefault, {
    packageRules: [
      {
        matchManagers: ["gomod"],
        matchFileNames: ["packages/caddy/go.mod"],
        groupName: "Caddy",
        groupSlug: "caddy",
        separateMultipleMajor: false,
        addLabels: ["caddy"],
        postUpgradeTasks: {
          commands: ["true"],
          fileFilters: ["go.mod"],
          executionMode: "branch",
        },
      },
    ],
  }),
  { gomod: [manifest("gomod", "packages/caddy/go.mod", targetDeps("gomod"))] },
);
const caddySecurity = matching(caddy, "gomod", "packages/caddy/go.mod", true)[0];
const caddyRoutine = matching(caddy, "gomod", "packages/caddy/go.mod", false).find((branch) =>
  depNames(branch).includes("example.com/go-patch"),
);
assert.deepEqual(depNames(caddySecurity), securityDeps.gomod);
assert.ok(caddyRoutine, "Caddy retains its local routine group");
assert.ok(caddyRoutine.branchName.includes("caddy"));
assert.ok(caddySecurity.addLabels.includes("caddy"));
assert.deepEqual(caddySecurity.postUpgradeTasks.commands, ["true"]);
assert.equal(caddySecurity.postUpgradeTasks.executionMode, "branch");

const baseline = structuredClone(resolvedDefault);
delete baseline.gomod;
delete baseline.npm;
delete baseline.pep621;
delete baseline.cargo;
delete baseline.vulnerabilityAlerts.branchTopic;
delete baseline.vulnerabilityAlerts.minimumGroupSize;
baseline.packageRules = baseline.packageRules.filter(
  (rule) =>
    ![
      "Group routine minor and patch updates by target manager",
      "Configure target-manager security commits",
    ].includes(rule.description),
);
const automergePolicy = mergeChildConfig(resolvedDefault, automergeConfig);
const familyFiles = {
  pep621: ["pyproject.toml", "tools/pyproject.toml"].map((packageFile) =>
    manifest(
      "pep621",
      packageFile,
      [
        update("opentelemetry-api", "minor", "1.46.0", {
          currentVersion: "1.45.0",
          versioning: "pep440",
        }),
        update("opentelemetry-sdk", "patch", "1.45.1", {
          currentVersion: "1.45.0",
          versioning: "pep440",
        }),
        update("opentelemetry-instrumentation-flask", "minor", "0.67b0", {
          currentVersion: "0.66b0",
          versioning: "pep440",
        }),
        update("opentelemetry-propagator-b3", "patch", "1.45.1", {
          currentVersion: "1.45.0",
          versioning: "pep440",
        }),
        update("pydantic", "minor", "2.15.0", { currentVersion: "2.14.0", versioning: "pep440" }),
        update("pydantic-settings", "patch", "2.16.1", {
          currentVersion: "2.16.0",
          versioning: "pep440",
        }),
        update("pydantic-core", "patch", "2.41.1", {
          currentVersion: "2.41.0",
          versioning: "pep440",
        }),
        update("flask", "patch", "3.1.1", { currentVersion: "3.1.0", versioning: "pep440" }),
      ],
      ["uv.lock"],
    ),
  ),
};
for (const policy of [resolvedDefault, automergePolicy]) {
  const all = await branches("github", config(policy), familyFiles);
  for (const { packageFile } of familyFiles.pep621) {
    const project = matching(all, "pep621", packageFile, false);
    const otel = branchWith(project, "opentelemetry-api");
    assert.deepEqual(depNames(otel), [
      "opentelemetry-api",
      "opentelemetry-instrumentation-flask",
      "opentelemetry-propagator-b3",
      "opentelemetry-sdk",
    ]);
    assert.equal(
      otel.automerge,
      false,
      "a coordinated pre-1.0 minor update keeps the whole family manual",
    );
    const pydantic = branchWith(project, "pydantic");
    assert.deepEqual(depNames(pydantic), ["pydantic", "pydantic-settings"]);
    assert.equal(pydantic.automerge, policy === automergePolicy);
    assert.notEqual(pydantic.branchName, otel.branchName);
    assert.notEqual(pydantic.branchName, branchWith(project, "pydantic-core").branchName);
    assert.notEqual(otel.branchName, branchWith(project, "flask").branchName);
    assert.deepEqual(packageFiles(otel), [packageFile]);
    assert.deepEqual(packageFiles(pydantic), [packageFile]);
    assert.equal(otel.minimumReleaseAge, "7 days");
  }
}
const stableOtelFiles = structuredClone(familyFiles);
for (const file of stableOtelFiles.pep621)
  file.deps = file.deps.filter((dep) => !dep.depName.includes("instrumentation"));
const stableOtel = await branches("github", config(automergePolicy), stableOtelFiles);
assert.equal(
  branchWith(stableOtel, "opentelemetry-api").automerge,
  true,
  "stable-family routine updates remain automergeable",
);
const earlySettings = await branches("github", config(automergePolicy), {
  pep621: [
    manifest("pep621", "pyproject.toml", [
      update("pydantic", "minor", "2.15.0", { currentVersion: "2.14.0", versioning: "pep440" }),
      update("pydantic-settings", "minor", "0.3.0", {
        currentVersion: "0.2.0",
        versioning: "pep440",
      }),
    ]),
  ],
});
assert.equal(earlySettings.length, 1);
assert.equal(
  earlySettings[0].automerge,
  false,
  "Pydantic's pre-1.0 integration also keeps the coordinated family manual",
);
const familyMajors = await branches("github", config(automergePolicy), {
  pep621: [
    manifest("pep621", "pyproject.toml", [
      update("opentelemetry-api", "major", "2.0.0", {
        currentVersion: "1.45.0",
        versioning: "pep440",
      }),
      update("opentelemetry-sdk", "patch", "1.45.1", {
        currentVersion: "1.45.0",
        versioning: "pep440",
      }),
      update("pydantic", "major", "3.0.0", { currentVersion: "2.14.0", versioning: "pep440" }),
      update("pydantic-settings", "patch", "2.16.1", {
        currentVersion: "2.16.0",
        versioning: "pep440",
      }),
    ]),
  ],
});
for (const [major, routine] of [
  ["opentelemetry-api", "opentelemetry-sdk"],
  ["pydantic", "pydantic-settings"],
]) {
  assert.equal(branchWith(familyMajors, major).automerge, false);
  assert.equal(branchWith(familyMajors, routine).automerge, true);
  assert.notEqual(
    branchWith(familyMajors, major).branchName,
    branchWith(familyMajors, routine).branchName,
  );
}
const otherDatasources = await branches("github", config(automergePolicy), {
  npm: [
    manifest("npm", "package.json", [
      update("opentelemetry-example", "patch", "1.0.1"),
      update("pydantic", "patch", "1.0.1"),
    ]),
  ],
});
assert.equal(otherDatasources.length, 1);
assert.equal(
  otherDatasources[0].groupName,
  "npm dependencies",
  "family names only affect Python registry packages",
);
const familyOverrides = ["old", "latest"].map((lane) => ({
  matchDatasources: ["pypi"],
  matchPackageNames: ["opentelemetry-*"],
  matchJsonata: [`managerData.depGroup = '${lane}'`],
  groupName: `OpenTelemetry ${lane} compatibility`,
}));
const laneFiles = {
  pep621: [
    manifest(
      "pep621",
      "pyproject.toml",
      ["old", "latest"].flatMap((depGroup) =>
        ["opentelemetry-api", "opentelemetry-sdk"].map((name) => ({
          ...update(name, "patch", "1.45.1", { currentVersion: "1.45.0", versioning: "pep440" }),
          managerData: { depGroup },
        })),
      ),
      ["uv.lock"],
    ),
  ],
};
const lanes = await branches(
  "github",
  config(automergePolicy, { packageRules: familyOverrides }),
  laneFiles,
);
assert.equal(
  lanes.length,
  2,
  "local compatibility lane names must not collapse onto the shared group slug",
);
for (const lane of lanes) {
  assert.equal(new Set(lane.upgrades.map((upgrade) => upgrade.managerData.depGroup)).size, 1);
  assert.deepEqual(depNames(lane), ["opentelemetry-api", "opentelemetry-sdk"]);
}
const alertCount = githubAlerts.length;
for (const name of ["opentelemetry-api", "pydantic"]) {
  securityNames.add(name);
  githubAlerts.push({
    security_vulnerability: {
      package: { ecosystem: "pip", name },
      first_patched_version: { identifier: "1.0.1" },
      severity: "high",
    },
    security_advisory: {
      identifiers: [],
      summary: "Fixture",
      description: "Fixture",
      severity: "high",
      references: [],
    },
  });
}
try {
  for (const source of ["github", "osv", "both"]) {
    const all = await branches(source, config(automergePolicy), {
      pep621: [
        manifest(
          "pep621",
          "pyproject.toml",
          ["opentelemetry-api", "pydantic"].map((name) =>
            update(name, "patch", "1.0.1", { versioning: "pep440" }),
          ),
        ),
      ],
    });
    for (const name of ["opentelemetry-api", "pydantic"]) {
      const security = branchWith(all, name);
      assert.equal(security.isVulnerabilityAlert, true);
      assert.equal(security.minimumReleaseAge, null);
      assert.equal(security.automerge, true);
      assert.equal(security.ignoreTests, false);
    }
  }
} finally {
  githubAlerts.splice(alertCount);
  for (const name of ["opentelemetry-api", "pydantic"]) securityNames.delete(name);
}
const baselineAutomergePolicy = mergeChildConfig(baseline, automergeConfig);
const controls = await branches("github", config(automergePolicy), {
  dockerfile: files.dockerfile,
  pip_requirements: files.pip_requirements,
});
const controlBaseline = await branches("github", config(baselineAutomergePolicy), {
  dockerfile: files.dockerfile,
  pip_requirements: files.pip_requirements,
});
for (const depName of ["node", "control-security"]) {
  const current = branchWith(controls, depName);
  const previous = branchWith(controlBaseline, depName);
  assert.equal(
    current.branchName,
    previous.branchName,
    `${depName}: non-target branch naming is unchanged`,
  );
  assert.equal(
    current.automerge,
    previous.automerge,
    `${depName}: non-target automerge is unchanged`,
  );
}
assert.equal(
  branchWith(controls, "node").automerge,
  true,
  "automerge policy still applies to docker digests",
);

for (const source of ["github", "osv", "both"]) {
  const reviewedBranches = await branches(source, config(automergePolicy));
  assert.ok(reviewedBranches.length > 0);
  for (const branch of reviewedBranches) {
    const eligible =
      branch.isVulnerabilityAlert ||
      branch.upgrades.every(
        (upgrade) =>
          upgrade.updateType !== "major" &&
          !upgrade.depName.endsWith("-prestable-minor") &&
          upgrade.depName !== "opentelemetry-instrumentation-requests",
      );
    assert.equal(branch.automerge, eligible, `${source}: ${branch.branchName} eligibility`);
    assert.equal(branch.automergeType, "pr");
    assert.equal(branch.platformAutomerge, true);
    assert.equal(branch.automergeStrategy, "rebase");
    assert.equal(branch.ignoreTests, false);
    assert.equal(branch.assignAutomerge, true);
  }
  assert.ok(reviewedBranches.some((branch) => branch.isVulnerabilityAlert));
  assert.ok(
    reviewedBranches.some((branch) =>
      branch.upgrades.some((upgrade) => upgrade.updateType === "major"),
    ),
    "major updates remain available for manual review and merge",
  );
  for (const manager of targetManagers) {
    const prefix = dependencyPrefixes[manager];
    const routine = branchWith(reviewedBranches, `${prefix}-patch`);
    const prestable = branchWith(reviewedBranches, `${prefix}-prestable-minor`);
    assert.equal(routine.automerge, true);
    assert.ok(depNames(routine).includes(`${prefix}-minor`));
    assert.ok(depNames(routine).includes(`${prefix}-prestable-patch`));
    assert.equal(prestable.automerge, false);
    assert.notEqual(routine.branchName, prestable.branchName);
    assert.ok(!depNames(prestable).includes(`${prefix}-minor`));
    assert.ok(!depNames(prestable).includes(`${prefix}-prestable-patch`));
  }
}
const lockMaintenance = mergeChildConfig(automergePolicy, automergePolicy.lockFileMaintenance);
assert.equal(lockMaintenance.automerge, true);
assert.equal(lockMaintenance.automergeType, "pr");
assert.equal(lockMaintenance.platformAutomerge, true);
assert.equal(resolvedDefault.minimumReleaseAge, "7 days");
assert.equal(
  branchWith(defaultBranches, "example.com/go-patch").upgrades.find(
    (upgrade) => upgrade.depName === "example.com/go-patch",
  ).minimumReleaseAge,
  "7 days",
  "dependency releases retain their age requirement",
);
const nixLocks = await branches(
  "github",
  config(resolvedDefault, { lockFileMaintenance: { enabled: true } }),
  { nix: [manifest("nix", "flake.nix", [], ["flake.lock"])] },
);
assert.equal(nixLocks.length, 1);
assert.equal(nixLocks[0].prTitle, "Lock file maintenance (nix: flake.nix)");
assert.equal(nixLocks[0].minimumReleaseAge, "7 days");
assert.equal(nixLocks[0].upgrades[0].minimumReleaseAge, "7 days");
assert.equal(nixLocks[0].upgrades[0].minimumReleaseAgeBehaviour, "timestamp-optional");
const githubApi = platformApis.get("github");
let ageStatus = "yellow";
platformApis.set("github", {
  ...githubApi,
  getBranchStatusCheck: async () => ageStatus,
  setBranchStatus: async ({ context, state }) => {
    assert.equal(context, "renovate/stability-days");
    ageStatus = state;
  },
});
setPlatformApi("github");
GlobalConfig.set({
  dryRun: null,
  productLinks: { documentation: "https://docs.renovatebot.com/" },
});
try {
  const upgrade = nixLocks[0].upgrades[0];
  assert.equal(upgrade.releaseTimestamp, undefined);
  const { isPending } = checkMinimumReleaseAge(upgrade, upgrade.releaseTimestamp);
  assert.equal(isPending, false);
  await setStability({ ...nixLocks[0], stabilityStatus: isPending ? "yellow" : "green" });
  assert.equal(ageStatus, "green", "an existing pending maintenance status is cleared");
} finally {
  platformApis.set("github", githubApi);
  setPlatformApi("github");
  GlobalConfig.reset();
}
const nixVersions = await branches("github", config(resolvedDefault), {
  nix: [
    manifest("nix", "flake.nix", [
      update("flake-input", "digest", "1.0.1", { datasource: "git-refs" }),
    ]),
  ],
});
assert.equal(nixVersions.length, 1);
assert.equal(nixVersions[0].upgrades[0].minimumReleaseAge, "7 days");
const uvLocks = await branches(
  "github",
  config(resolvedDefault, { lockFileMaintenance: { enabled: true } }),
  { pep621: [manifest("pep621", "pyproject.toml", [], ["uv.lock"])] },
);
assert.equal(uvLocks.length, 1);
assert.equal(uvLocks[0].upgrades[0].minimumReleaseAge, "7 days");
assert.equal(checkMinimumReleaseAge(uvLocks[0].upgrades[0], undefined).isPending, true);
const uvPreset = JSON.parse(await readFile("uv-lock-maintenance.json", "utf8"));
const uvPolicy = mergeChildConfig(automergePolicy, uvPreset);
for (const [policy, lockFile, manual] of [
  [automergePolicy, "uv.lock", false],
  [uvPolicy, "uv.lock", true],
  [uvPolicy, "tools/uv.lock", false],
]) {
  const packageFile = lockFile.replace("uv.lock", "pyproject.toml");
  const [branch] = await branches(
    "github",
    config(policy, { lockFileMaintenance: { enabled: true } }),
    { pep621: [manifest("pep621", packageFile, [], [lockFile])] },
  );
  assert.equal(branch.automerge, !manual, lockFile);
  assert.equal(checkMinimumReleaseAge(branch.upgrades[0], undefined).isPending, !manual, lockFile);
}
const namedLocks = await branches(
  "github",
  config(resolvedDefault, { lockFileMaintenance: { enabled: true } }),
  {
    nix: [manifest("nix", "flake.nix", [])],
    terraform: [
      manifest("terraform", "infra/tailscale/versions.tf", []),
      manifest("terraform", "infra/dns/versions.tf", []),
    ],
    pep621: [
      manifest("pep621", "pyproject.toml", [], ["uv.lock"]),
      manifest("pep621", "tools/pyproject.toml", [], ["tools/uv.lock"]),
    ],
    npm: [manifest("npm", "package.json", [], ["package-lock.json"])],
  },
);
assert.deepEqual(
  namedLocks
    .map(({ branchName, prTitle }) => ({ branchName, prTitle }))
    .sort((a, b) => a.branchName.localeCompare(b.branchName)),
  [
    {
      branchName: "renovate/lock-file-maintenance",
      prTitle: "Lock file maintenance (terraform + nix)",
    },
    {
      branchName: "renovate/package.json-lock-file-maintenance",
      prTitle: "Lock file maintenance (npm: package.json)",
    },
    {
      branchName: "renovate/pyproject.toml-lock-file-maintenance",
      prTitle: "Lock file maintenance (pep621: pyproject.toml)",
    },
    {
      branchName: "renovate/tools/pyproject.toml-lock-file-maintenance",
      prTitle: "Lock file maintenance (pep621: tools/pyproject.toml)",
    },
  ],
);
assert.deepEqual(
  namedLocks
    .find(({ branchName }) => branchName === "renovate/lock-file-maintenance")
    .upgrades.map(({ manager }) => manager)
    .sort(),
  ["nix", "terraform", "terraform"],
  "the maintenance title must describe a branch shared by multiple managers",
);
for (const eligible of [true, false]) {
  const all = await branches(
    "github",
    config(automergePolicy, { lockFileMaintenance: { enabled: true, automerge: eligible } }),
    { npm: [manifest("npm", "package.json", [], ["package-lock.json"])] },
  );
  assert.equal(all.length, 1);
  assert.equal(all[0].isLockFileMaintenance, true);
  assert.equal(all[0].minimumReleaseAge, "7 days");
  assert.equal(all[0].upgrades[0].minimumReleaseAge, "7 days");
  assert.equal(checkMinimumReleaseAge(all[0].upgrades[0], undefined).isPending, true);
  assert.equal(all[0].automerge, eligible, "lock refreshes honor the repository opt-out");
}
const eligibilityCases = [
  ["patch", "1.0.0", "1.0.1", true],
  ["patch", "0.2.0", "0.2.1", true],
  ["minor", "1.0.0", "1.1.0", true],
  ["minor", "0.2.0", "0.3.0", false],
  ["minor", null, "1.1.0", false],
  ["major", "0.2.0", "1.0.0", false],
  ["major", "1.0.0", "2.0.0", false],
  ["pin", "1.0.0", "1.0.0", true],
  ["pinDigest", "1.0.0", "1.0.0", true],
  ["digest", "1.0.0", "1.0.0", true],
  ["replacement", "1.0.0", "1.0.0", false],
];
for (const [
  index,
  [updateType, currentVersion, newVersion, eligible],
] of eligibilityCases.entries()) {
  const depName = `eligibility-${index}`;
  const all = await branches("github", config(automergePolicy), {
    npm: [
      manifest("npm", "package.json", [
        update(depName, updateType, newVersion, { currentVersion }),
      ]),
    ],
  });
  assert.equal(
    branchWith(all, depName).automerge,
    eligible,
    `${updateType} from ${currentVersion}: explicit automerge eligibility`,
  );
}
for (const profile of ["default.json", "application.json", "library.json"]) {
  const policy = JSON.parse(await readFile(profile, "utf8"));
  assert.notEqual(policy.automerge, true, `${profile} does not opt repositories in`);
  assert.ok(!policy.extends?.some((preset) => preset.includes(":automerge")));
}

// These fixtures exercise branch policy only; Renovate 44.30.3 cannot discover workspaces from metadata.
console.log(`Grouping regression checks passed for Renovate ${pkg.version}.`);
