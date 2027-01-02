/**
 * One package name, everywhere.
 *
 * The Android applicationId is what Play sells and what every RTDN notification
 * carries. The server used to expect a different package (com.myjourney.app), so
 * once the app was published the webhook would have classified every
 * notification as a different app and ignored it, and purchase verification
 * would have asked Google about a package nobody was buying. Billing would have
 * failed closed and silently.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

const gradle = read("android/app/build.gradle");
const applicationId = (gradle.match(/applicationId\s+"([^"]+)"/) || [])[1];
const capacitor = JSON.parse(read("capacitor.config.json"));
const strings = read("android/app/src/main/res/values/strings.xml");
const verifyFn = read("supabase/functions/verify-play-purchase/index.ts");
const webhookCore = read("supabase/functions/_shared/play-webhook-core.mjs");

test("the Android applicationId is the single source of truth", () => {
  assert.ok(applicationId, "build.gradle must declare an applicationId");
  assert.equal(applicationId, "com.mjourny.app");
});

test("every server-side package constant matches the applicationId", async () => {
  const core = await import(
    pathToFileURL(path.join(ROOT, "supabase", "functions", "_shared", "play-webhook-core.mjs")).href
  );
  assert.equal(core.EXPECTED_PACKAGE_NAME, applicationId, "the RTDN webhook must accept the sold package");

  const verifyDefault = (verifyFn.match(/const DEFAULT_PACKAGE_NAME = "([^"]+)"/) || [])[1];
  assert.equal(verifyDefault, applicationId, "purchase verification must ask Google about the sold package");
});

test("the Capacitor config, the native strings and the public page agree", () => {
  assert.equal(capacitor.appId, applicationId);
  assert.match(strings, new RegExp("<string name=\"package_name\">" + applicationId + "</string>"));
  assert.match(strings, new RegExp("<string name=\"custom_url_scheme\">" + applicationId + "</string>"));
  // The public deletion page ships with the deletion branch; check it when present.
  const pagePath = path.join(ROOT, "delete-account.html");
  if (fs.existsSync(pagePath)) {
    assert.ok(fs.readFileSync(pagePath, "utf8").includes(applicationId), "the public deletion page names the package");
  }
});

test("no server file still expects the old package", () => {
  const files = [
    "supabase/functions/_shared/play-webhook-core.mjs",
    "supabase/functions/_shared/billing-security.mjs",
    "supabase/functions/verify-play-purchase/index.ts",
    "supabase/functions/play-billing-webhook/index.ts",
  ];
  for (const file of files) {
    assert.ok(!read(file).includes("com.myjourney.app"), file + " still expects the old package");
  }
  assert.ok(!webhookCore.includes("com.myjourney.app"));
});
