import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

function readRepoFile(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function normalizeAsset(raw) {
  return raw.startsWith("./") ? raw : `./${raw}`;
}

function extractVersionedAssetsFromHtml(html) {
  return [...html.matchAll(/(?:href|src)="([^"]+\?v=\d+)"/g)]
    .map((m) => normalizeAsset(m[1]))
    .sort();
}

function extractSwAssets(swSource) {
  const match = swSource.match(/const\s+ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, "Could not find `const ASSETS = [...]` in sw.js");
  return [...match[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

export function checkPwaAssetSync(indexHtml, swSource, privacyHtml) {
  const htmlVersioned = extractVersionedAssetsFromHtml(indexHtml);
  const swAssets = extractSwAssets(swSource);
  const swVersioned = swAssets.filter((a) => /\?v=\d+$/.test(a)).sort();

  assert.deepEqual(
    swVersioned,
    htmlVersioned,
    "Versioned ?v= assets in sw.js ASSETS do not match index.html. " +
      "Update matching ?v= URLs in both index.html and sw.js (and bump CACHE in sw.js)."
  );

  if (privacyHtml) {
    const indexCss = htmlVersioned.find((a) => a.startsWith("./styles.css?v="));
    const privacyVersioned = extractVersionedAssetsFromHtml(privacyHtml);
    const privacyCss = privacyVersioned.find((a) => a.startsWith("./styles.css?v="));
    assert.equal(
      privacyCss,
      indexCss,
      `privacy.html loads ${privacyCss} but index.html loads ${indexCss}. ` +
        "Keep styles.css?v= matching across index.html, privacy.html, and sw.js."
    );
  }
}

test("index.html, privacy.html, and sw.js keep ?v= cache-busting versions in sync", () => {
  checkPwaAssetSync(
    readRepoFile("./index.html"),
    readRepoFile("./sw.js"),
    readRepoFile("./privacy.html")
  );
});

test("every asset listed in sw.js ASSETS exists on disk", () => {
  const swAssets = extractSwAssets(readRepoFile("./sw.js"));
  for (const asset of swAssets) {
    if (asset === "./") continue;
    const filePath = asset.replace(/^\.\//, "").replace(/\?.*$/, "");
    assert.ok(
      existsSync(new URL(`./${filePath}`, import.meta.url)),
      `sw.js caches "${asset}", but "${filePath}" does not exist on disk. Remove or fix the entry in sw.js.`
    );
  }
});
