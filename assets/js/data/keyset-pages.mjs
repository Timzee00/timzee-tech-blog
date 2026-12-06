/**
 * Read a complete relation in stable, bounded keyset pages.
 *
 * Callers must order by a unique, immutable key and apply the matching
 * exclusive cursor filter. Offset pagination is intentionally avoided because
 * inserts between requests can shift later pages.
 */
export async function fetchAllKeysetRows(fetchPage, {
  pageSize = 500,
  cursorForRow,
  maxPages = 1000
} = {}) {
  if (typeof fetchPage !== "function") throw new TypeError("fetchPage must be a function.");
  if (typeof cursorForRow !== "function") throw new TypeError("cursorForRow must be a function.");
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 1000) {
    throw new RangeError("pageSize must be an integer between 1 and 1000.");
  }
  if (!Number.isInteger(maxPages) || maxPages < 1) {
    throw new RangeError("maxPages must be a positive integer.");
  }

  const rows = [];
  let cursor = null;
  const seenCursors = new Set();

  for (let pageNumber = 0; pageNumber < maxPages; pageNumber += 1) {
    const result = await fetchPage({ cursor, limit: pageSize });
    if (result?.error) throw result.error;

    const page = Array.isArray(result?.data) ? result.data : [];
    if (page.length > pageSize) {
      throw new Error("Paged query returned more rows than requested.");
    }

    rows.push(...page);
    // Do not infer exhaustion from a short page: PostgREST may enforce a
    // server-side max_rows lower than the requested limit. Continue until an
    // empty cursor page proves there are no further visible rows.
    if (page.length === 0) return rows;

    const nextCursor = cursorForRow(page[page.length - 1]);
    if (nextCursor === null || nextCursor === undefined || String(nextCursor) === "") {
      throw new Error("Paged query returned rows without a usable cursor.");
    }

    const fingerprint = String(nextCursor);
    if (seenCursors.has(fingerprint)) {
      throw new Error("Paged query repeated a cursor; refusing an infinite pagination loop.");
    }
    seenCursors.add(fingerprint);
    cursor = nextCursor;
  }

  throw new Error(`Paged query exceeded the safety limit of ${maxPages} pages.`);
}
