/**
 * Which files of one item to keep, given the checksums the archive already
 * holds. Pure. A file is left out when its checksum is known, or when an
 * earlier file of the same item has the same bytes. Order is kept.
 */
export function splitDuplicates(checksums: string[], known: Set<string>): { keep: number[]; skipped: number[] } {
  const seen = new Set<string>();
  const keep: number[] = [];
  const skipped: number[] = [];
  checksums.forEach((checksum, index) => {
    if (known.has(checksum) || seen.has(checksum)) skipped.push(index);
    else { seen.add(checksum); keep.push(index); }
  });
  return { keep, skipped };
}
