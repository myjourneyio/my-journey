/** The Android build must ship the GooglePlayBilling bridge that js/billing.js calls. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const plugin = read('android/app/src/main/java/com/myjourney/app/GooglePlayBillingPlugin.java');
const main = read('android/app/src/main/java/com/myjourney/app/MainActivity.java');
const gradle = read('android/app/build.gradle');
const billingJs = read('js/billing.js');

test('MainActivity registers the plugin before super.onCreate', () => {
  const reg = main.indexOf('registerPlugin(GooglePlayBillingPlugin.class)');
  const sup = main.indexOf('super.onCreate');
  assert.ok(reg > -1 && sup > -1 && reg < sup);
});

test('the Play Billing library is version 8 or higher', () => {
  const match = gradle.match(/implementation "com\.android\.billingclient:billing:(\d+)\.\d+\.\d+"/);
  assert.ok(match, 'missing Play Billing dependency in android/app/build.gradle');
  assert.ok(Number(match[1]) >= 8, 'Play Billing dependency must be version 8 or higher, found ' + match[0]);
});

test('plugin name and every method billing.js calls exist', () => {
  assert.match(plugin, /@CapacitorPlugin\(name = "GooglePlayBilling"\)/);
  const called = [...billingJs.matchAll(/Plugins\??\.GooglePlayBilling\??\.(\w+)/g)].map((m) => m[1]);
  assert.ok(called.length >= 3);
  for (const method of new Set(called)) {
    assert.match(plugin, new RegExp('@PluginMethod\\s+public void ' + method + '\\('), 'missing native method ' + method);
  }
});

test('plugin returns the fields billing.js reads including pending state', () => {
  for (const field of ['"products"', '"productId"', '"price"', '"currency"', '"priceAmountMicros"', '"purchaseToken"', '"orderId"', '"purchases"', '"state"', '"pending"']) {
    assert.ok(plugin.includes(field), 'missing ' + field);
  }
});

test('plugin uses Billing Library 8 APIs and guards concurrent connection attempts', () => {
  assert.match(plugin, /QueryProductDetailsResult/);
  assert.match(plugin, /getProductDetailsList\(\)/);
  assert.match(plugin, /enableAutoServiceReconnection\(\)/);
  assert.match(plugin, /PendingPurchasesParams/);
  assert.ok(!/queryPurchaseHistoryAsync/.test(plugin), 'queryPurchaseHistoryAsync was removed in Billing 8');
  assert.match(plugin, /isConnecting/);
  assert.match(plugin, /pendingConnectWaiters/);
  assert.match(plugin, /Purchase\.PurchaseState\.PENDING/);
});

test('plugin never hardcodes a price and does not acknowledge purchases itself', () => {
  assert.ok(!/\$\s?\d|USD|\d+\.\d{2}/.test(plugin.replace(/\/\*[\s\S]*?\*\//g, '')));
  assert.ok(!/acknowledgePurchase/.test(plugin));
});

test('Java braces and parentheses are balanced', () => {
  for (const src of [plugin, main]) {
    const stripped = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/"(?:[^"\\]|\\.)*"/g, '""');
    for (const [o, c] of [['{', '}'], ['(', ')']]) {
      assert.equal(stripped.split(o).length, stripped.split(c).length, 'unbalanced ' + o + c);
    }
  }
});
