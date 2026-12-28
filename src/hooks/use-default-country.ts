'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_COUNTRY, isCountryCode, type CountryCode } from '@/lib/phone/normalize';

let cached: Promise<CountryCode | null> | null = null;

/** Load (once per page) the workspace's default country for phone numbers. */
export function loadDefaultCountry(): Promise<CountryCode | null> {
  cached ??= fetch('/api/account/country')
    .then((r) => (r.ok ? r.json() : { country: DEFAULT_COUNTRY }))
    .then((d: { country?: unknown }) => (d.country === null ? null : isCountryCode(d.country) ? d.country : DEFAULT_COUNTRY))
    .catch(() => DEFAULT_COUNTRY);
  return cached;
}

/** Forget the cached country (after an admin changes it). */
export function resetDefaultCountry(): void {
  cached = null;
}

export function useDefaultCountry(): CountryCode | null {
  const [country, setCountry] = useState<CountryCode | null>(DEFAULT_COUNTRY);
  useEffect(() => {
    let live = true;
    void loadDefaultCountry().then((c) => live && setCountry(c));
    return () => {
      live = false;
    };
  }, []);
  return country;
}
