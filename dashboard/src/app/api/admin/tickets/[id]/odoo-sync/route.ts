import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { pullOdooTicketStatus } from '@/lib/odoo/ticket-sync';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const db = createAdminClient() || supabase;

    let body: any = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const manualCustomerId = body?.odoo_customer_id ? Number(body.odoo_customer_id) : null;
    if (manualCustomerId && !isNaN(manualCustomerId) && manualCustomerId > 0) {
      const { data: ticket } = await db
        .from('tickets')
        .select('id, organization_property_id')
        .eq('id', id)
        .maybeSingle();

      if (ticket?.organization_property_id) {
        const { data: op } = await db
          .from('organization_properties')
          .select('property_id')
          .eq('id', ticket.organization_property_id)
          .maybeSingle();

        if (op?.property_id) {
          await db
            .from('properties')
            .update({ odoo_customer_id: manualCustomerId })
            .eq('id', op.property_id);
        }
      }
    }

    const result = await pullOdooTicketStatus({ db, ticketId: id });

    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: 400 });
    }

    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Odoo sync failed' }, { status: 500 });
  }
}
