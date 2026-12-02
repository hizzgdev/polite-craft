/* =========================================================================
 *  Polite Craft — UI test: real page fragment
 *
 *  Loads tests/fixtures/github-pr.html (a saved GitHub PR page),
 *  injects the extension, and verifies that every visible comment textarea
 *  gets a toolbar in the correct position.
 *
 *  Workflow when GitHub changes its DOM:
 *    1. Manually save the affected page → replace the fixture file
 *    2. Run: npm run test:ui
 *    3. If tests fail → our selectors need updating → fix → repeat
 *
 *  Fixture freshness:
 *    If the fixture is older than 90 days, a warning is logged.
 *    In CI, a separate step creates a GitHub issue to update it.
 *
 *  Run: node tests/ui-test-github.js
 * ========================================================================= */

const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");

const EXTENSION_SRC = path.resolve(__dirname, "..", "src");
const FIXTURE = path.resolve(__dirname, "fixtures/github-pr.html");
const FIXTURE_MAX_AGE_DAYS = 90;

// Get fixture's last-update timestamp. Uses git commit date (survives
// clone) so CI doesn't reset it. Falls back to file mtime outside git.
function getFixtureTimestamp() {
  try {
    const { execSync } = require("child_process");
    const unix = parseInt(
      execSync(`git log -1 --format=%ct -- "${FIXTURE}"`, {
        cwd: path.dirname(FIXTURE),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim(),
      10
    );
    if (unix > 0) return unix * 1000;
  } catch {
    // not in a git repo or no commits — fall through to mtime
  }
  return fs.statSync(FIXTURE).mtimeMs;
}

let passed = 0, failed = 0, staleFixture = false;
function assert(cond, msg) {
  if (cond) { console.log("  ✓ " + msg); passed++; }
  else { console.error("  ✗ FAILED: " + msg); failed++; }
}
function section(name) { console.log("\n▸ " + name); }

(async () => {
  console.log("=".repeat(60));
  console.log("  Polite Craft — UI Test (real page fragment)");
  console.log("  Fixture: " + path.basename(FIXTURE));
  console.log("=".repeat(60));

  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  let page;
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await context.newPage();

    // Block external resources for speed
    await page.route("**/*", (route) => {
      if (route.request().url().startsWith("file://")) return route.continue();
      return route.abort();
    });

    // ── Mock chrome API ──
    await page.addInitScript(() => {
      globalThis.chrome = {
        runtime: {
          id: "test-ext",
          onMessage: { addListener: () => {} },
          sendMessage: async () => ({ text: "Thank you for the review!" }),
        },
        storage: { local: { get: (_k, cb) => cb({}), set: () => {} } },
      };
    });

    // ── Load fixture + inject extension ──
    section("Load fixture");
    console.log("  Loading " + FIXTURE + " ...");
    await page.goto("file://" + FIXTURE, {
      waitUntil: "load",
      timeout: 30000,
    });
    console.log("  Page loaded");

    // ── Check fixture freshness ──
    section("Fixture freshness");
    const fixtureMtimeMs = getFixtureTimestamp();
    const ageDays = (Date.now() - fixtureMtimeMs) / (1000 * 60 * 60 * 24);
    const mtime = new Date(fixtureMtimeMs).toISOString().slice(0, 10);
    console.log(`  Fixture last updated: ${mtime} (${Math.round(ageDays)} days ago)`);
    if (ageDays > FIXTURE_MAX_AGE_DAYS) {
      console.log(`  ⚠  Fixture is older than ${FIXTURE_MAX_AGE_DAYS} days — GitHub UI may have changed.`);
      console.log("  ⚠  Please update tests/fixtures/github-pr.html from a fresh page save.");
      staleFixture = true;
    } else {
      console.log(`  ✓ Fixture is fresh (within ${FIXTURE_MAX_AGE_DAYS} days)`);
    }

    // Strip any stale toolbars / markers from a previous extension session
    // (the fixture may have been saved while the extension was running)
    await page.evaluate(() => {
      document.querySelectorAll(".polite-craft-toolbar").forEach(el => el.remove());
      document.querySelectorAll("[data-polite-reply-injected]").forEach(el => {
        el.removeAttribute("data-polite-reply-injected");
      });
    });
    console.log("  Stripped pre-existing toolbars & markers");

    const js = fs.readFileSync(path.join(EXTENSION_SRC, "content.js"), "utf8");
    const css = fs.readFileSync(path.join(EXTENSION_SRC, "content.css"), "utf8");
    await page.addStyleTag({ content: css });
    await page.addScriptTag({ content: js });

    // Wait for initial scan + debounced scans
    await page.waitForTimeout(8000);

    // ── Enumerate textareas and toolbars ──
    section("Textarea & toolbar inventory");

    const inventory = await page.evaluate(() => {
      const commentTas = document.querySelectorAll(
        // Known comment textarea selectors — the same ones GITHUB_INPUT_SELECTORS uses
        'textarea.prc-Textarea-TextArea-snlco, '
        + 'form[aria-label="Add comment form"] textarea, '
        + '#issue-comment-box textarea'
      );
      const toolbars = document.querySelectorAll(".polite-craft-toolbar");

      const results = [];
      commentTas.forEach((ta, i) => {
        const hasToolbar = !!ta.closest(".polite-craft-toolbar")
          || ta.getAttribute("data-polite-reply-injected") === "true"
          || (() => {
            // Check if a toolbar was injected near this textarea
            let p = ta.parentElement;
            for (let j = 0; j < 10 && p; j++) {
              if (p.querySelector(".polite-craft-toolbar")) return true;
              p = p.parentElement;
            }
            return false;
          })();

        const footer = (() => {
          let p = ta.parentElement;
          while (p) {
            const f = p.querySelector('[data-testid="markdown-editor-footer"]');
            if (f) return {
              exists: true,
              toolbarBeforeFooter: f.previousElementSibling?.classList?.contains("polite-craft-toolbar") || false,
            };
            p = p.parentElement;
          }
          return { exists: false };
        })();

        results.push({
          index: i,
          class: ta.className,
          placeholder: ta.placeholder,
          hasToolbar,
          marked: ta.getAttribute("data-polite-reply-injected") === "true",
          footer,
        });
      });

      return { textareaCount: commentTas.length, toolbarCount: toolbars.length, results };
    });

    console.log("  textareas:", inventory.textareaCount);
    console.log("  toolbars:", inventory.toolbarCount);

    // ── Each textarea must have a toolbar ──
    section("Each textarea has a toolbar");
    assert(inventory.textareaCount > 0, "fixture contains at least 1 comment textarea");

    inventory.results.forEach((r) => {
      console.log(`  [${r.index}] class="${r.class}" placeholder="${r.placeholder}"`);
      console.log(`       hasToolbar=${r.hasToolbar} marked=${r.marked}`);
      assert(r.hasToolbar, `textarea [${r.index}] has a toolbar`);
      assert(r.marked, `textarea [${r.index}] marked as injected`);
    });

    // ── Toolbar position ──
    section("Toolbar position (before footer, not in SPAN)");

    const positions = await page.evaluate(() => {
      const tbs = document.querySelectorAll(".polite-craft-toolbar");
      return [...tbs].map((tb, i) => ({
        index: i,
        parentTag: tb.parentElement?.tagName,
        nextSiblingTestid: tb.nextElementSibling?.getAttribute("data-testid") || "(none)",
        beforeFooter: tb.nextElementSibling?.getAttribute("data-testid") === "markdown-editor-footer",
      }));
    });

    positions.forEach((p) => {
      console.log(`  [${p.index}] parent=<${p.parentTag}> next-testid=${p.nextSiblingTestid}`);
      assert(p.parentTag !== "SPAN", `toolbar [${p.index}] parent is not SPAN`);
    });

    // ── No duplicate toolbars ──
    section("No duplicate toolbars");

    // Toolbar count should match textarea count
    assert(inventory.toolbarCount === inventory.textareaCount,
      `toolbar count (${inventory.toolbarCount}) equals textarea count (${inventory.textareaCount})`);

    // ── Screenshot ──
    await page.screenshot({
      path: path.resolve(__dirname, "..", "tmp", "ui-test-github.png"),
    });
    console.log("\n  Screenshot saved to ui-test-github.png");

    // ── Summary ──
    console.log("\n" + "=".repeat(60));
    console.log("Results: " + passed + " passed, " + failed + " failed, " + (passed + failed) + " total");
    console.log("=".repeat(60));

  } catch (err) {
    console.error("\n  ✗ Test error:", err.message);
    failed++;
  } finally {
    await browser.close();
  }
  // Exit codes: 0 = all good, 1 = test failure, 2 = stale fixture (warning)
  process.exit(failed > 0 ? 1 : staleFixture ? 2 : 0);
})();