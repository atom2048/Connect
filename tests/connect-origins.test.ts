import { describe, expect, it } from 'vitest';
import { LEGACY_CONNECT_ORIGIN, OFFICIAL_CONNECT_ORIGIN, shareOrigin } from '../src/config';
import { buildProfileQRUrl, profileIdFromQR } from '../src/profileQr';
import { configuredOrigins } from '../worker/origins';

describe('Connect production origins', () => {
  it('keeps both canonical origins in the allowlist with whitespace and duplicates', () => {
    expect(configuredOrigins(` ${LEGACY_CONNECT_ORIGIN}, ${OFFICIAL_CONNECT_ORIGIN}, ${LEGACY_CONNECT_ORIGIN}, `))
      .toEqual([LEGACY_CONNECT_ORIGIN, OFFICIAL_CONNECT_ORIGIN]);
  });

  it('accepts only explicit serialized web origins', () => {
    expect(configuredOrigins(`*,null,invalid,${OFFICIAL_CONNECT_ORIGIN}/,${OFFICIAL_CONNECT_ORIGIN}`))
      .toEqual([OFFICIAL_CONNECT_ORIGIN]);
    expect(configuredOrigins(undefined)).toEqual([]);
  });

  it('generates share URLs for the official origin and accepts either production profile QR', () => {
    expect(shareOrigin(LEGACY_CONNECT_ORIGIN)).toBe(OFFICIAL_CONNECT_ORIGIN);
    expect(shareOrigin(OFFICIAL_CONNECT_ORIGIN)).toBe(OFFICIAL_CONNECT_ORIGIN);
    expect(shareOrigin('http://localhost:4173')).toBe('http://localhost:4173');
    expect(profileIdFromQR(buildProfileQRUrl('person_1', OFFICIAL_CONNECT_ORIGIN), LEGACY_CONNECT_ORIGIN)).toBe('person_1');
    expect(profileIdFromQR(buildProfileQRUrl('person_1', LEGACY_CONNECT_ORIGIN), OFFICIAL_CONNECT_ORIGIN)).toBe('person_1');
  });
});
