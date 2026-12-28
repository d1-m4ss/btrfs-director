import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Offline twin of the contrast probe in tests/unraid-vm/security.mjs: the shipped token palettes must already meet
// WCAG AA for text before a browser measures them in the VM. Colors are read from tokens.css (scoped to #btrfs-director).
const css = readFileSync("src/frontend/tokens.css", "utf8");
function declared(selector) {
  for (const match of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const head = match[1].replace(/\/\*[\s\S]*?\*\//g, "");
    if (
      head
        .split(",")
        .map((part) => part.trim())
        .includes(selector)
    ) {
      const out = {};
      for (const pair of match[2].matchAll(/--([\w-]+):\s*([^;]+);/g))
        out[pair[1]] = pair[2].trim();
      if (out["bg-canvas"]) return out;
    }
  }
  return null;
}
function hex(value) {
  const digits = value.replace("#", ""),
    full =
      digits.length === 3 ? [...digits].map((c) => c + c).join("") : digits;
  assert.match(full, /^[0-9a-fA-F]{6}$/, "Unsupported color " + value);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}
function luminance(rgb) {
  const [r, g, b] = rgb.map((v) => {
    v /= 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const base = declared("#btrfs-director");
const themes = {
  black: base,
  gray: { ...base, ...declared('#btrfs-director[data-palette="gray"]') },
  white: { ...base, ...declared('#btrfs-director[data-palette="white"]') },
  azure: { ...base, ...declared('#btrfs-director[data-palette="azure"]') },
};

test("contrast helper matches the WCAG reference values", () => {
  assert.equal(Math.round(contrast("#000000", "#ffffff") * 100) / 100, 21);
  assert.equal(Math.round(contrast("#777777", "#ffffff") * 100) / 100, 4.48);
  assert.equal(contrast("#123456", "#123456"), 1);
});

test("every theme resolves the palette tokens used by the workspace", () => {
  for (const [name, palette] of Object.entries(themes)) {
    assert.ok(palette, name + " palette missing");
    for (const key of [
      "bg-canvas",
      "bg-sidebar",
      "bg-subtle",
      "bg-surface",
      "bg-selected",
      "bg-input",
      "border-subtle",
      "border-strong",
      "text-primary",
      "text-secondary",
      "text-muted",
      "accent",
      "accent-on-selected",
      "danger-text",
      "success-text",
      "warning-text",
      "progress-track",
    ])
      assert.ok(palette[key], name + " lacks --" + key);
  }
});

test("every shipped theme keeps AA text contrast on its surfaces", () => {
  for (const [name, palette] of Object.entries(themes)) {
    for (const fg of ["text-primary", "text-secondary", "text-muted"])
      for (const bg of [
        "bg-canvas",
        "bg-surface",
        "bg-sidebar",
        "bg-selected",
      ]) {
        const ratio = contrast(palette[fg], palette[bg]);
        assert.ok(
          ratio >= 4.5,
          name +
            " " +
            fg +
            " on " +
            bg +
            " is " +
            ratio.toFixed(2) +
            " (" +
            palette[fg] +
            " on " +
            palette[bg] +
            ")",
        );
      }
    for (const [label, fg, bg] of [
      ["accent on surface", "accent", "bg-surface"],
      ["accent on canvas", "accent", "bg-canvas"],
      ["accent on selected", "accent-on-selected", "bg-selected"],
      ["danger on surface", "danger-text", "bg-surface"],
      ["success on surface", "success-text", "bg-surface"],
      ["warning on surface", "warning-text", "bg-surface"],
    ]) {
      const ratio = contrast(palette[fg], palette[bg]);
      assert.ok(
        ratio >= 4.5,
        name +
          " " +
          label +
          " is " +
          ratio.toFixed(2) +
          " (" +
          palette[fg] +
          " on " +
          palette[bg] +
          ")",
      );
    }
  }
});

test("the four fixed themes use four distinct backgrounds", () => {
  assert.equal(
    new Set(
      Object.values(themes).map((palette) =>
        palette["bg-canvas"].toLowerCase(),
      ),
    ).size,
    4,
  );
});

test("components and workspace CSS consume only tokens, not raw colors", () => {
  for (const file of [
    "src/frontend/components.css",
    "src/frontend/BTRDWorkspace.css",
  ]) {
    const text = readFileSync(file, "utf8");
    assert.equal(
      /#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(text),
      false,
      file + " contains raw colors outside tokens.css",
    );
  }
});
