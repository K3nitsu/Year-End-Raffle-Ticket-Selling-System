import { useCallback, useEffect, useState } from 'react';
import { isDatabaseSetupError, safeErrorMessage, supabase } from '../../lib/supabase';
import type { Availability, RaffleSettings } from '../../types';

export function usePublicRaffle() {
  const [settings, setSettings] = useState<RaffleSettings | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setNeedsSetup(false);

    const [settingsResult, availabilityResult] = await Promise.all([
      supabase.from('raffle_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.rpc('get_public_availability'),
    ]);

    const rawError = settingsResult.error ?? availabilityResult.error;

    if (rawError) {
      // A missing table or function means the SQL files were not applied yet.
      // Show setup instructions instead of the raw Postgres message.
      if (isDatabaseSetupError(rawError)) {
        setNeedsSetup(true);
      } else {
        setError(safeErrorMessage(rawError, 'The raffle details could not be loaded.'));
      }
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

  return { settings, availability, loading, error, needsSetup, reload: load };
}
