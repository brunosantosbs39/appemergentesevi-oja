// With a cursor-based infinite query, a refetch walks every saved page to
// rebuild the cursor chain. Do this on demand once the user has opened history.
export function hasFeedHistory(data) {
  return (data?.pages?.length ?? 0) > 1;
}

export function canAutomaticallyRefreshFeed(query) {
  return !hasFeedHistory(query.state.data);
}

export function feedRefreshInterval(query) {
  return canAutomaticallyRefreshFeed(query) ? 30_000 : false;
}
