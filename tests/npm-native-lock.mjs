import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const packageDir = process.env.RENOVATE_PACKAGE_DIR;
if (!packageDir) throw new Error("Set RENOVATE_PACKAGE_DIR to the Renovate package directory.");
const renovate = (path) => import(pathToFileURL(resolve(packageDir, "dist", path)));
const { init } = await renovate("logger/index.js");
await init();
const { init: initCache } = await renovate("util/cache/memory/index.js");
initCache();
const { GlobalConfig } = await renovate("config/global.js");
const { setCustomEnv } = await renovate("util/env.js");
const { generateLockFile } = await renovate("modules/manager/npm/post-update/npm.js");

// The local registry has no tarballs: --package-lock-only must resolve metadata
// without installing code. Each case gets an empty npm cache and checkout.
const root = await mkdtemp(join(tmpdir(), "renovate-npm-age-"));
let versions;
let registry;
const server = createServer((request, response) => {
  const name = request.url.slice(1);
  if (!["age-fixture", "transitive-fixture"].includes(name)) {
    response.writeHead(404).end();
    return;
  }
  const times = {};
  const manifests = {};
  for (const [version, timestamp] of Object.entries(versions)) {
    if (timestamp) times[version] = timestamp;
    manifests[version] = {
      name,
      version,
      ...(name === "age-fixture" ? { dependencies: { "transitive-fixture": "*" } } : {}),
      dist: {
        tarball: `${registry}/${name}/-/${name}-${version}.tgz`,
        integrity: "sha512-Zml4dHVyZQ==",
      },
    };
  }
  response.setHeader("Content-Type", "application/json");
  response.end(
    JSON.stringify({
      name,
      versions: manifests,
      time: times,
      "dist-tags": { latest: Object.keys(versions).at(-1) },
    }),
  );
});
await new Promise((accept) => server.listen(0, "127.0.0.1", accept));
registry = `http://127.0.0.1:${server.address().port}`;

let sequence = 0;
async function generate({
  directory = "",
  range = "*",
  releases,
  sync = true,
  security = false,
  npmrc = "",
  environment = {},
}) {
  versions = releases;
  const localDir = join(root, String(sequence++));
  const manifest = join(directory, "package.json");
  const lock = join(directory, "package-lock.json");
  await mkdir(dirname(join(localDir, manifest)), { recursive: true });
  await writeFile(
    join(localDir, manifest),
    JSON.stringify({ name: "fixture", version: "1.0.0", dependencies: { "age-fixture": range } }),
  );
  const npmrcContent = `registry=${registry}\nfetch-retries=0\n${npmrc}`;
  await writeFile(join(localDir, directory, ".npmrc"), npmrcContent);
  // A pre-existing young lock must be removed, not trusted on regeneration.
  await writeFile(
    join(localDir, lock),
    JSON.stringify({
      name: "fixture",
      lockfileVersion: 3,
      packages: { "node_modules/age-fixture": { version: "9.0.0" } },
    }),
  );
  GlobalConfig.set({ localDir, binarySource: "global", allowScripts: false, executionTimeout: 1 });
  setCustomEnv({
    HOME: localDir,
    NPM_CONFIG_USERCONFIG: join(localDir, "absent-user-npmrc"),
    NPM_CONFIG_GLOBALCONFIG: join(localDir, "absent-global-npmrc"),
    ...environment,
  });
  const upgrade = {
    manager: "npm",
    packageFile: manifest,
    managerData: { npmLock: lock },
    isLockFileMaintenance: !security,
    isVulnerabilityAlert: security,
    minimumReleaseAge: security ? null : "7 days",
    minimumReleaseAgeRepository: "7 days",
    minimumReleaseAgePackageManagerSync: sync,
  };
  const result = await generateLockFile(
    directory,
    { NPM_CONFIG_CACHE: join(localDir, "cache") },
    "package-lock.json",
    upgrade,
    [upgrade],
    npmrcContent,
  );
  if (!result.error) {
    assert.equal(
      result.lockFile,
      await readFile(join(localDir, lock), "utf8"),
      "inspect the written artifact, not only the result flag",
    );
    result.packages = JSON.parse(result.lockFile).packages;
  }
  return result;
}

// An acceptance predicate for the artifact, not a deployed CI gate. This keeps
// the distinction between native resolution and strict age verification visible.
function finalArtifactHasKnownOldDates(result, releases) {
  return Object.entries(result.packages)
    .filter(([path]) => path !== "")
    .every(([, entry]) => {
      const timestamp = releases[entry.version];
      return (
        timestamp &&
        Number.isFinite(Date.parse(timestamp)) &&
        Date.parse(timestamp) <= Date.parse("2026-12-22T00:00:00Z")
      );
    });
}

try {
  const knownDates = { "1.0.0": "2000-01-01T00:00:00Z", "1.1.0": "2999-01-01T00:00:00Z" };
  for (const directory of ["", "web", "internal/controller/ui"]) {
    const result = await generate({ directory, releases: knownDates });
    assert.equal(result.error, false, result.stderr);
    assert.equal(result.beforeFallback, false);
    assert.equal(result.packages["node_modules/age-fixture"].version, "1.0.0");
    assert.equal(result.packages["node_modules/transitive-fixture"].version, "1.0.0");
    assert.ok(finalArtifactHasKnownOldDates(result, knownDates));
  }
  const blocked = await generate({ range: "1.1.0", releases: knownDates });
  assert.equal(
    blocked.error,
    true,
    "unsatisfiable young-only manifest must not retry unconstrained",
  );
  assert.match(blocked.stderr, /with a date before/);
  const fallback = await generate({ range: "1.1.0", releases: knownDates, sync: false });
  assert.equal(fallback.error, false, fallback.stderr);
  assert.equal(fallback.beforeFallback, true, "reproduce the old unconstrained retry");
  assert.equal(fallback.packages["node_modules/age-fixture"].version, "1.1.0");
  const security = await generate({ range: "1.1.0", releases: knownDates, security: true });
  assert.equal(security.error, false, security.stderr);
  assert.equal(security.packages["node_modules/age-fixture"].version, "1.1.0");
  const nativeSecurity = await generate({
    range: "1.1.0",
    releases: knownDates,
    security: true,
    npmrc: "min-release-age=7\n",
  });
  assert.equal(
    nativeSecurity.error,
    true,
    "the security exemption does not override a repository-native cooldown",
  );
  assert.match(nativeSecurity.stderr, /ETARGET/);
  const environment = await generate({
    releases: knownDates,
    environment: { NPM_CONFIG_BEFORE: "2999-12-31T00:00:00Z" },
  });
  assert.equal(environment.error, false, environment.stderr);
  assert.equal(
    environment.packages["node_modules/age-fixture"].version,
    "1.0.0",
    "CLI cutoff beats the environment",
  );
  const stricter = await generate({ releases: knownDates, npmrc: "before=1999-01-01T00:00:00Z\n" });
  assert.equal(stricter.error, true, "stricter .npmrc is retained without fallback");
  const native = await generate({ releases: knownDates, npmrc: "min-release-age=7\n" });
  assert.equal(native.error, false, native.stderr);
  assert.equal(native.packages["node_modules/age-fixture"].version, "1.0.0");
  const overridden = await generate({
    releases: knownDates,
    npmrc: "min-release-age=7\n",
    environment: { NPM_CONFIG_MIN_RELEASE_AGE: "0" },
  });
  assert.equal(overridden.error, false, overridden.stderr);
  assert.equal(
    overridden.packages["node_modules/age-fixture"].version,
    "1.1.0",
    "environment can override native .npmrc age when Renovate omits --before",
  );
  const unknownDates = { ...knownDates, "1.2.0": null };
  const unknown = await generate({ releases: unknownDates });
  assert.equal(unknown.error, false, unknown.stderr);
  assert.equal(
    unknown.packages["node_modules/age-fixture"].version,
    "1.2.0",
    "record native npm's missing-date gap",
  );
  assert.equal(
    finalArtifactHasKnownOldDates(unknown, unknownDates),
    false,
    "a final-artifact gate must reject the native result",
  );
  console.log(
    "Native npm artifacts: root/nested + transitive cutoff, young-only failure/no fallback, security, CLI/environment precedence and native .npmrc passed; unknown dates and native age environment overrides remain limitations.",
  );
} finally {
  setCustomEnv({});
  await new Promise((accept) => server.close(accept));
  await rm(root, { recursive: true, force: true });
}
