export function stageResources(entries, start, end) {
  const result = { script: { bytes: 0, transfer: 0, requests: 0, paths: [] },
    api: { bytes: 0, transfer: 0, requests: 0, paths: [] } };
  for (const entry of entries) {
    if (entry.responseEnd <= start || entry.responseEnd > end) continue;
    const url = new URL(entry.name);
    const target = url.pathname.startsWith('/chunks/') ? result.script :
      url.pathname.startsWith('/api/') ? result.api : undefined;
    if (!target) continue;
    target.requests++;
    target.bytes += entry.encodedBodySize;
    target.transfer += entry.transferSize;
    target.paths.push(url.pathname);
  }
  return result;
}

export function scriptExecution(coverage, origin) {
  return coverage.filter(entry => entry.url.startsWith(origin + '/chunks/')).map(entry => ({
    path: new URL(entry.url).pathname,
    functions: entry.functions.length,
    entered: entry.functions.filter(fn => fn.ranges.some(range => range.count > 0)).length,
  })).sort((a, b) => a.path.localeCompare(b.path));
}

export function aggregateLayout(entries) {
  const eligible = entries.filter(entry => !entry.hadRecentInput).sort((a, b) => a.startTime - b.startTime);
  let score = 0;
  let session = 0;
  let start = -Infinity;
  let last = -Infinity;
  for (const entry of eligible) {
    if (entry.startTime - last > 1000 || entry.startTime - start > 5000) {
      start = entry.startTime;
      session = 0;
    }
    last = entry.startTime;
    session += entry.value;
    score = Math.max(score, session);
  }
  return score;
}

export function compareReports(split, single) {
  const a = split.stages[0].script.bytes;
  const b = single.stages[0].script.bytes;
  return { splitInitial: a, singleInitial: b, saved: b - a, percent: b ?
    Math.round((b - a) * 1000 / b) / 10 : 0 };
}
