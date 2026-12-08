import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { syncOpenOdooTickets } from '@/lib/odoo/ticket-sync';

export async function GET() {
  try {
    const supabase = await createClient();
    const db = createAdminClient() || supabase;
    const result = await syncOpenOdooTickets({ db, force: true, limit: 50 });
    return NextResponse.json({ success: true, ...result });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Odoo cron sync failed' },
      { status: 500 }
    );
  }
}
