import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readRepoFile(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function extractAppThemes(appSource) {
  const match = appSource.match(/const\s+THEMES\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(match, "Could not find `const THEMES = [...]` in app.js");
  const themes = {};
  for (const m of match[1].matchAll(/\{\s*id:\s*"(\w+)"[\s\S]*?color:\s*"(#[0-9a-fA-F]{6})"/g)) {
    themes[m[1]] = m[2].toLowerCase();
  }
  assert.ok(Object.keys(themes).length > 0, "Expected at least one theme in app.js THEMES");
  return themes;
}

function extractHtmlColors(html, filename) {
  const match = html.match(/var\s+COLORS\s*=\s*\{([\s\S]*?)\};/);
  assert.ok(match, `Could not find pre-paint \`var COLORS = {...}\` in ${filename}`);
  const colors = {};
  for (const m of match[1].matchAll(/(\w+):\s*"(#[0-9a-fA-F]{6})"/g)) {
    colors[m[1]] = m[2].toLowerCase();
  }
  return colors;
}

test("index.html and privacy.html pre-paint theme COLORS match THEMES in app.js", () => {
  const appThemes = extractAppThemes(readRepoFile("./app.js"));
  for (const htmlFile of ["./index.html", "./privacy.html"]) {
    const htmlColors = extractHtmlColors(readRepoFile(htmlFile), htmlFile);
    assert.deepEqual(
      htmlColors,
      appThemes,
      `Pre-paint theme COLORS in ${htmlFile} drifted from THEMES in app.js. ` +
        "Update COLORS in index.html and privacy.html whenever a theme ID or status-bar color changes in app.js."
    );
  }
});

test("every non-default theme in app.js has a matching :root[data-theme] block in styles.css", () => {
  const appThemes = extractAppThemes(readRepoFile("./app.js"));
  const css = readRepoFile("./styles.css");
  const cssThemeIds = new Set(
    [...css.matchAll(/:root\[data-theme="(\w+)"\]/g)].map((m) => m[1])
  );

  for (const id of Object.keys(appThemes)) {
    if (id === "seiheki") continue; // seiheki is the default :root palette
    assert.ok(
      cssThemeIds.has(id),
      `Theme "${id}" is defined in app.js THEMES but has no :root[data-theme="${id}"] rule in styles.css.`
    );
  }
});

test("manifest.webmanifest theme_color matches default seiheki theme color", () => {
  const appThemes = extractAppThemes(readRepoFile("./app.js"));
  const manifest = JSON.parse(readRepoFile("./manifest.webmanifest"));
  assert.equal(
    manifest.theme_color?.toLowerCase(),
    appThemes.seiheki,
    "manifest.webmanifest theme_color drifted from seiheki in app.js THEMES. Update manifest.webmanifest."
  );
});
