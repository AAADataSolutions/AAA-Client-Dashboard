import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/audit/logger';
import {
  normalizeDid,
  normalizePortalUsername,
  pbxAddBlacklistedNumbers,
  pbxRemoveBlacklistedNumber,
  PbxServerId,
} from '@/lib/pbx/client';

function parseBlockedNumbersInput(raw: string | string[]): string[] {
  const parts = Array.isArray(raw) ? raw : String(raw || '').split(/[\s,;\n\r]+/);
  const cleaned = parts
    .map((n) => normalizeDid(n))
    .filter((n) => n.length >= 7 && n.length <= 15);
  return Array.from(new Set(cleaned));
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const db = createAdminClient() || supabase;
    const { searchParams } = new URL(request.url);
    const propertyId = searchParams.get('property_id') || '';

    let query = db
      .from('property_blacklisted_numbers')
      .select('*, property:properties(id, name)')
      .order('created_at', { ascending: false });

    if (propertyId && propertyId !== 'ALL') {
      query = query.eq('property_id', propertyId);
    }

    const { data, error } = await query;
    if (error) {
      if (error.message?.includes('does not exist') || error.message?.includes('schema cache')) {
        return NextResponse.json({ success: true, data: [], tableMissing: true });
      }
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true, data: data || [] });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const db = createAdminClient() || supabase;
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const body = await request.json();
    const { property_id, did = 'ALL', blocked_numbers, reason } = body;

    if (!property_id) {
      return NextResponse.json({ success: false, error: 'Property is required.' }, { status: 400 });
    }

    const numbers = parseBlockedNumbersInput(blocked_numbers);
    if (numbers.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Enter at least one valid 10-digit caller number.' },
        { status: 400 }
      );
    }

    const [{ data: prop }, { data: orgProp }] = await Promise.all([
      db.from('properties').select('id, name, default_pbx_server_id').eq('id', property_id).maybeSingle(),
      db
        .from('organization_properties')
        .select('organization_id, organization:organizations(id, name, email, portal_username)')
        .eq('property_id', property_id)
        .limit(1)
        .maybeSingle(),
    ]);

    const org = Array.isArray(orgProp?.organization) ? orgProp?.organization[0] : orgProp?.organization;
    const orgId = org?.id || orgProp?.organization_id || null;
    const serverId = ([1, 2, 3].includes(Number(prop?.default_pbx_server_id))
      ? Number(prop?.default_pbx_server_id)
      : 1) as PbxServerId;
    const cleanDid = did === 'ALL' ? 'ALL' : normalizeDid(did) || 'ALL';
    const username = org
      ? normalizePortalUsername((org as any).portal_username || org.email, org.name)
      : 'admin@activetelephones.com';

    let syncedToPbx = false;
    try {
      const pbxRes = await pbxAddBlacklistedNumbers({
        username,
        server_id: serverId,
        did: cleanDid,
        property_name: prop?.name || 'Property',
        blocked_numbers: numbers,
        organization_id: orgId,
        property_id,
      });
      syncedToPbx = Boolean(pbxRes.success && !pbxRes.simulated);
    } catch {
      syncedToPbx = false;
    }

    const rows = numbers.map((num) => ({
      organization_id: orgId,
      property_id,
      did: cleanDid,
      blocked_number: num,
      reason: reason?.trim() || null,
      pbx_server_id: serverId,
      synced_to_pbx: syncedToPbx,
      created_by: user?.id || null,
    }));

    const { data: inserted, error } = await db
      .from('property_blacklisted_numbers')
      .upsert(rows, { onConflict: 'property_id,did,blocked_number' })
      .select('*, property:properties(id, name)');

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }

    await logAuditEvent({
      action: 'BLACKLIST_NUMBERS_ADDED',
      entity_type: 'PROPERTY',
      entity_id: property_id,
      entity_name: prop?.name || property_id,
      changes: { did: cleanDid, blocked_numbers: numbers, synced_to_pbx: syncedToPbx },
    });

    return NextResponse.json({
      success: true,
      data: inserted || [],
      syncedToPbx,
      message: `Blocked ${numbers.length} caller number${numbers.length === 1 ? '' : 's'}.`,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createClient();
    const db = createAdminClient() || supabase;
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Blacklist record id is required.' }, { status: 400 });
    }

    const { data: existing } = await db
      .from('property_blacklisted_numbers')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (existing) {
      try {
        await pbxRemoveBlacklistedNumber({
          username: 'admin@activetelephones.com',
          server_id: ([1, 2, 3].includes(Number(existing.pbx_server_id)) ? Number(existing.pbx_server_id) : 1) as PbxServerId,
          did: existing.did,
          blocked_number: existing.blocked_number,
          organization_id: existing.organization_id,
          property_id: existing.property_id,
        });
      } catch {
        // non-blocking
      }
    }

    const { error } = await db.from('property_blacklisted_numbers').delete().eq('id', id);
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: 'Caller unblocked successfully.' });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
