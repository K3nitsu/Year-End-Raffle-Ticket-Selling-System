import { useCallback, useEffect, useState } from 'react';
import { safeErrorMessage, supabase } from '../../lib/supabase';
import type { Availability, RaffleSettings } from '../../types';

export function usePublicRaffle() {
  const [settings, setSettings] = useState<RaffleSettings | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const [settingsResult, availabilityResult] = await Promise.all([
      supabase.from('raffle_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.rpc('get_public_availability'),
    ]);

    if (settingsResult.error || availabilityResult.error) {
      setError(
        safeErrorMessage(
          settingsResult.error ?? availabilityResult.error,
          'The raffle details could not be loaded.',
        ),
      );
      setLoading(false);
      return;
    }

    setSettings((settingsResult.data as RaffleSettings | null) ?? null);
    setAvailability((availabilityResult.data as Availability | null) ?? null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { settings, availability, loading, error, reload: load };
}
