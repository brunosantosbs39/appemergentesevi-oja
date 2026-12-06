import test from "node:test";
import assert from "node:assert/strict";
import { hasHomeSessionHint } from "../frontend/src/lib/homeSessionHint.mjs";

test("fresh visitors skip all auth initialization", () => {
  assert.equal(hasHomeSessionHint("", null), false);
  assert.equal(hasHomeSessionHint("__client_uat=0; theme=dark", null), false);
  assert.equal(hasHomeSessionHint("other=__session=not-a-session", "0"), false);
});

test("known sessions load Clerk to check, never authorize on the hint", () => {
  assert.equal(hasHomeSessionHint("theme=dark; __session=test-placeholder", null), true);
  assert.equal(hasHomeSessionHint("__session_instance=test-placeholder", null), true);
  assert.equal(hasHomeSessionHint("", "1"), true);
});
