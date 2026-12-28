'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { api, SELECT } from '@/components/leads/shared';
import { resetDefaultCountry } from '@/hooks/use-default-country';
import { useCan } from '@/hooks/use-can';
import { COUNTRIES, type CountryCode } from '@/lib/phone/normalize';

/** Settings → Lead sources: the default country for reading phone numbers. */
export function PhoneCountrySettings() {
  const t = useTranslations('Duplicates.settings');
  const canEdit = useCan('edit-settings');
  const [country, setCountry] = useState<CountryCode | null | undefined>(undefined);

  useEffect(() => {
    api<{ country: CountryCode | null }>('/api/account/country')
      .then((d) => setCountry(d.country))
      .catch(() => setCountry(null));
  }, []);

  const save = async (value: string) => {
    const next = value ? (value as CountryCode) : null;
    const prev = country;
    setCountry(next);
    try {
      await api('/api/account/country', { method: 'PATCH', body: JSON.stringify({ country: next }) });
      resetDefaultCountry();
      toast.success(t('saved'));
    } catch (err) {
      setCountry(prev);
      toast.error((err as Error).message);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('title')}</CardTitle>
        <CardDescription>{t('desc')}</CardDescription>
      </CardHeader>
      <CardContent>
        <select
          className={SELECT}
          value={country ?? ''}
          disabled={!canEdit || country === undefined}
          onChange={(e) => void save(e.target.value)}
          aria-label={t('title')}
        >
          {(Object.keys(COUNTRIES) as CountryCode[]).map((c) => (
            <option key={c} value={c}>
              {t(`country.${c}`)} (+{COUNTRIES[c].dial})
            </option>
          ))}
          <option value="">{t('none')}</option>
        </select>
      </CardContent>
    </Card>
  );
}
