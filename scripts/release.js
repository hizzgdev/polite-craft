#!/usr/bin/env node
/* =========================================================================
 *  Polite Craft — release script
 *
 *  Bumps the version in src/manifest.json, syncs package.json,
 *  commits + tags + pushes. CI picks up the tag and creates a
 *  GitHub Release with the zipped extension.
 *
 *  Usage:
 *    node scripts/release.js patch            # 0.2.1 → 0.2.2
 *    node scripts/release.js minor            # 0.2.1 → 0.3.0
 *    node scripts/release.js 1.0.0            # set exact version
 * ========================================================================= */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const MANIFEST_PATH = path.join(ROOT, "src", "manifest.json");
const PKG_PATH = path.join(ROOT, "package.json");

// ── Parse argument ────────────────────────────────────────────────────
const arg = process.argv[2];
if (!arg) {
  console.error("Usage: node scripts/release.js <patch|minor|major|X.Y.Z>");
  process.exit(1);
}

// ── Read current version from manifest ─────────────────────────────────
const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
const current = manifest.version;
if (!current) {
  console.error("✗ No version field in src/manifest.json");
  process.exit(1);
}

// ── Compute new version ────────────────────────────────────────────────
let next;
const parts = current.split(".").map(Number);
if (/^\d+\.\d+\.\d+$/.test(arg)) {
  next = arg;
} else if (arg === "major") {
  next = `${parts[0] + 1}.0.0`;
} else if (arg === "minor") {
  next = `${parts[0]}.${parts[1] + 1}.0`;
} else if (arg === "patch") {
  next = `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
} else {
  console.error(`✗ Unknown version specifier: "${arg}". Use patch|minor|major|X.Y.Z`);
  process.exit(1);
}

console.log(`${current} → ${next}`);

// ── Write manifest ─────────────────────────────────────────────────────
manifest.version = next;
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + "\n");
console.log("✓ src/manifest.json updated");

// ── Sync package.json ──────────────────────────────────────────────────
const pkg = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
pkg.version = next;
fs.writeFileSync(PKG_PATH, JSON.stringify(pkg, null, 2) + "\n");
console.log("✓ package.json synced");

// ── Git: commit + tag + push ───────────────────────────────────────────
function run(cmd) {
  console.log(`  $ ${cmd}`);
  execSync(cmd, { cwd: ROOT, stdio: "inherit" });
}

run("git add src/manifest.json package.json");
run(`git commit -m "release: v${next}"`);
run(`git tag v${next}`);
run("git push");
run("git push --tags");

console.log(`\n✓ Release v${next} pushed. CI will build and publish the zip.`);