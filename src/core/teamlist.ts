/** Eine Zeile = ein Team. Aufzählungszeichen fallen weg; Nummern nur, wenn die ganze Liste
 *  fortlaufend nummeriert ist – sonst bleibt z. B. „1. FC Pfeifen“ unverändert. */
export function parseTeamList(value: string): string[] {
  const lines = value.split('\n').map((l) => l.replace(/^\s*[-*•]\s+/, '').trim()).filter(Boolean);
  const numbered = lines.length > 1 && lines.every((l, i) => new RegExp(`^${i + 1}[.)]\\s+\\S`).test(l));
  return numbered ? lines.map((l) => l.replace(/^\d+[.)]\s+/, '')) : lines;
}

