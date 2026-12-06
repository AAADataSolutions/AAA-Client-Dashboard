import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { isOdooConfigured, odooSearchCustomer } from '@/lib/odoo/client';

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    if (!isOdooConfigured()) {
      return NextResponse.json(
        { success: false, error: 'Odoo API credentials are not configured.' },
        { status: 400 }
      );
    }

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get('q') || '').trim();
    if (!q) {
      return NextResponse.json({ success: true, customers: [] });
    }

    const res = await odooSearchCustomer({ q });
    if (!res.success) {
      return NextResponse.json(
        { success: false, error: res.error || 'Failed to search Odoo customers.' },
        { status: 400 }
      );
    }

    const payload = res.data;
    const rawList = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.customers)
      ? payload.customers
      : Array.isArray(payload?.data?.customers)
      ? payload.data.customers
      : Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.results)
      ? payload.results
      : [];

    const customers = rawList
      .map((c: any) => ({
        id: Number(c.id || c.customer_id),
        name: c.name || c.display_name || `Customer #${c.id || c.customer_id}`,
        phone: c.phone || c.mobile || '',
        email: c.email || '',
      }))
      .filter((c: any) => !isNaN(c.id) && c.id > 0);

    return NextResponse.json({ success: true, customers });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
