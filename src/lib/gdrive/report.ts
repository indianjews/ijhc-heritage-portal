/**
 * The skipped / failed files report, as CSV. Pure and client-safe: the
 * preview screen builds it in the browser, the status page's route on the
 * server, from the same function.
 *
 * UTF-8 with a byte-order mark, so Excel opens Hebrew paths correctly; CRLF
 * line ends; every cell quoted, quotes doubled. A cell that would start a
 * formula (= + - @, tab, CR) is prefixed with an apostrophe, so a file named
 * "=HYPERLINK(...)" is shown as text, never run.
 */

export interface ReportRow {
  path: string;
  fileName: string;
  reason: string;
}

const BOM = '\uFEFF';

export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function reportCsv(rows: ReportRow[]): string {
  const lines = [['Path', 'File Name', 'Reason'], ...rows.map((r) => [r.path, r.fileName, r.reason])];
  return BOM + lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

/** The report's file name, ASCII only so every browser keeps it. */
export function reportFileName(folderName: string): string {
  const ascii = folderName.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return `drive-import-${ascii || 'folder'}-skipped.csv`;
}
