import test from "node:test";
import assert from "node:assert/strict";
import {
  canAutomaticallyRefreshFeed,
  feedRefreshInterval,
  hasFeedHistory
} from "../frontend/src/lib/feedRefresh.mjs";

const queryWith = (length) => ({
  state: { data: length === undefined ? undefined : { pages: Array.from({ length }, () => ({ items: [] })) } }
});

test("new feed queries and the first page keep automatic updates", () => {
  for (const length of [undefined, 0, 1]) {
    const query = queryWith(length);
    assert.equal(hasFeedHistory(query.state.data), false);
    assert.equal(canAutomaticallyRefreshFeed(query), true);
    assert.equal(feedRefreshInterval(query), 30_000);
  }
});

test("opening history stops full-chain automatic refreshes until back to one page", () => {
  const query = queryWith(3);
  assert.equal(hasFeedHistory(query.state.data), true);
  assert.equal(canAutomaticallyRefreshFeed(query), false);
  assert.equal(feedRefreshInterval(query), false);
  query.state.data.pages = query.state.data.pages.slice(0, 1);
  assert.equal(canAutomaticallyRefreshFeed(query), true);
  assert.equal(feedRefreshInterval(query), 30_000);
});
