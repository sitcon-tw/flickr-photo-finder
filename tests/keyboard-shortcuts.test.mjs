import assert from "node:assert/strict";
import { test } from "node:test";
import { shortcutAction } from "../app/keyboard-shortcuts.js";

const state = { helpOpen: false, overlayOpen: false, hasCandidate: false, hasSearch: false };
const action = (key, overrides = {}, event = {}) => shortcutAction({ key, ...event }, { ...state, ...overrides });

test("keyboard shortcuts recognize search, help, focused photo and non-empty search", () => {
  assert.equal(action("/"), "focusSearch");
  assert.equal(action("?", {}, { shiftKey: true }), "openHelp");
  assert.equal(action("a", { hasCandidate: true }), "toggleCandidate");
  assert.equal(action("a"), null);
  assert.equal(action("Escape", { hasSearch: true }), "clearSearch");
  assert.equal(action("Escape"), null);
});

test("typing, IME composition, repeating keys and browser modifiers do not trigger commands", () => {
  for (const event of [
    { target: { closest: () => true } },
    { target: { isContentEditable: true } },
    { isComposing: true },
    { defaultPrevented: true },
    { ctrlKey: true },
    { metaKey: true },
    { altKey: true },
    { repeat: true },
  ]) {
    for (const key of ["/", "?", "a"]) {
      assert.equal(action(key, { hasCandidate: true }, event), null);
    }
  }
  assert.equal(action("Escape", { hasSearch: true }, { target: { closest: () => true } }), null);
});

test("Escape closes help or the existing overlay before clearing search", () => {
  assert.equal(action("Escape", { helpOpen: true, overlayOpen: true, hasSearch: true }), "closeHelp");
  assert.equal(action("Escape", { overlayOpen: true, hasSearch: true }), "closeOverlay");
  assert.equal(action("/", { overlayOpen: true }), null);
  assert.equal(action("a", { helpOpen: true, hasCandidate: true }), null);
});
