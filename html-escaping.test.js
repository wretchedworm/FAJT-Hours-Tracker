import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const appSource = readFileSync(new URL("./app.js", import.meta.url), "utf8");

test("app.js uses escapeHtml() instead of partial ad-hoc .replace() HTML escaping", () => {
  // Strip the body of escapeHtml() itself so only callers are checked.
  const lines = appSource.split("\n");
  let insideEscapeHtml = false;
  const offenders = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*function\s+escapeHtml\s*\(/.test(line)) {
      insideEscapeHtml = true;
      continue;
    }
    if (insideEscapeHtml) {
      if (/^\s*\}/.test(line)) insideEscapeHtml = false;
      continue;
    }
    if (/\.replace\([^)]*["']&(amp|lt|gt|quot|#39);["']\)/.test(line)) {
      offenders.push(`app.js:${i + 1}: ${line.trim()}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    "Found partial ad-hoc HTML escaping in app.js. Use escapeHtml() instead so &, <, >, \", and ' are all escaped:\n" +
      offenders.join("\n")
  );
});

test("escapeHtml() escapes all five HTML special characters safely", () => {
  const match = appSource.match(/function\s+escapeHtml\s*\([^)]*\)\s*\{[\s\S]*?\n\}/);
  assert.ok(match, "Could not find function escapeHtml() in app.js");
  const escapeHtml = vm.runInNewContext(`(${match[0]})`);

  assert.equal(
    escapeHtml(`<script>"A & B's"</script>`),
    "&lt;script&gt;&quot;A &amp; B&#39;s&quot;&lt;/script&gt;"
  );
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
  assert.equal(escapeHtml("Darren"), "Darren");
});
