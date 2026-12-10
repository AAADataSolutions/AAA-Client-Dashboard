'use client';

import { useEffect, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';

/**
 * Subscribes to Supabase Realtime changes for a specific ticket's comments and status,
 * with a lightweight silent fallback poll while the drawer is open.
 */
export function useTicketRealtime(
  ticketId: string | null | undefined,
  onRemoteUpdate: () => void
) {
  const callbackRef = useRef(onRemoteUpdate);
  callbackRef.current = onRemoteUpdate;

  useEffect(() => {
    if (!ticketId) return;

    const supabase = createClient();
    const channel = supabase
      .channel(`ticket-realtime-${ticketId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'ticket_comments',
          filter: `ticket_id=eq.${ticketId}`,
        },
        () => {
          callbackRef.current();
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'tickets',
          filter: `id=eq.${ticketId}`,
        },
        () => {
          callbackRef.current();
        }
      )
      .subscribe();

    // Lightweight 5s fallback poll in case Realtime publication isn't enabled yet
    const fallbackTimer = setInterval(() => {
      callbackRef.current();
    }, 5000);

    return () => {
      clearInterval(fallbackTimer);
      supabase.removeChannel(channel);
    };
  }, [ticketId]);
}
