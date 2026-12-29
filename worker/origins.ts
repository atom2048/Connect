export function configuredOrigins(value: string | undefined): string[] {
  const origins = new Set<string>();
  for (const entry of (value ?? '').split(',')) {
    const candidate = entry.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (['https:', 'http:'].includes(url.protocol) && candidate === url.origin) {
        origins.add(candidate);
      }
    } catch {
      // Malformed entries grant no access.
    }
  }
  return [...origins];
}
