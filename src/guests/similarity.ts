function sanitize(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function jaroWinkler(a: string, b: string): number {
  const s1 = sanitize(a);
  const s2 = sanitize(b);
  if (!s1 || !s2) {
    return 0;
  }
  if (s1 === s2) {
    return 1;
  }

  const len1 = s1.length;
  const len2 = s2.length;
  const matchDistance = Math.max(Math.floor(Math.max(len1, len2) / 2) - 1, 0);

  const s1Matches: boolean[] = new Array(len1).fill(false);
  const s2Matches: boolean[] = new Array(len2).fill(false);

  let matches = 0;
  for (let i = 0; i < len1; i += 1) {
    const start = Math.max(0, i - matchDistance);
    const end = Math.min(i + matchDistance + 1, len2);
    for (let j = start; j < end; j += 1) {
      if (s2Matches[j]) continue;
      if (s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches += 1;
      break;
    }
  }

  if (matches === 0) {
    return 0;
  }

  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < len1; i += 1) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) {
      k += 1;
    }
    if (s1[i] !== s2[k]) {
      transpositions += 1;
    }
    k += 1;
  }

  const jaro =
    (matches / len1 + matches / len2 + (matches - transpositions / 2) / matches) / 3;

  let prefix = 0;
  for (let i = 0; i < Math.min(4, Math.min(s1.length, s2.length)); i += 1) {
    if (s1[i] === s2[i]) {
      prefix += 1;
    } else {
      break;
    }
  }

  const winkler = jaro + prefix * 0.1 * (1 - jaro);
  return Math.min(1, Math.max(0, winkler));
}

export function tokenizeContext(input: string): string[] {
  return sanitize(input)
    .split(" ")
    .filter((token) => token.length > 2);
}
