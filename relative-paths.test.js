import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

function readRepoFile(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

test("HTML pages use relative href/src paths so GitHub Pages subpath hosting works", () => {
  const offenders = [];
  for (const file of ["index.html", "privacy.html"]) {
    const lines = readRepoFile(`./${file}`).split("\n");
    for (let i = 0; i < lines.length; i++) {
      // Match root-relative href="/..." or src="/..." (but not protocol-relative "//...")
      const matches = [...lines[i].matchAll(/\b(?:href|src)="(\/(?!\/)[^"]*)"/g)];
      for (const m of matches) {
        offenders.push(`${file}:${i + 1}: ${m[0]}`);
      }
    }
  }

  assert.deepEqual(
    offenders,
    [],
    "Found root-relative path(s) that break on GitHub Pages subpath hosting (/FAJT-Hours-Tracker/). " +
      'Use relative paths like "./" or "icons/..." instead:\n' +
      offenders.join("\n")
  );
});

test("manifest.webmanifest uses relative start_url and icon paths", () => {
  const manifest = JSON.parse(readRepoFile("./manifest.webmanifest"));
  assert.ok(
    !String(manifest.start_url || "").startsWith("/"),
    `manifest.webmanifest start_url "${manifest.start_url}" must be relative (e.g. "./") for GitHub Pages.`
  );
  for (const icon of manifest.icons || []) {
    assert.ok(
      !String(icon.src || "").startsWith("/"),
      `manifest.webmanifest icon src "${icon.src}" must be relative (e.g. "icons/...") for GitHub Pages.`
    );
  }
});
