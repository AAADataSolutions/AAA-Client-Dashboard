import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/audit/logger';

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;
    const { searchParams } = new URL(request.url);

    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, parseInt(searchParams.get('limit') || '10', 10));
    const search = searchParams.get('search')?.trim() || '';
    const orgId = searchParams.get('orgId') || 'ALL';
    const status = searchParams.get('status') || 'ALL';
    const e911Filter = searchParams.get('e911') || 'ALL';
    const rayBaumFilter = searchParams.get('rayBaum') || 'ALL';
    const billingStatusFilter = searchParams.get('billingStatus') || 'ALL';
    const sortBy = searchParams.get('sortBy') || 'NAME_ASC';

    // 1. Fetch Properties
    let query = supabase.from('properties').select('*', { count: 'exact' });
    if (search) {
      query = query.or(`name.ilike.%${search}%,city.ilike.%${search}%,state.ilike.%${search}%,address.ilike.%${search}%,general_manager_name.ilike.%${search}%,contact_person_name.ilike.%${search}%,general_manager_email.ilike.%${search}%`);
    }
    if (e911Filter === 'VERIFIED') query = query.eq('ray_baud_and_logs_enabled', true);
    else if (e911Filter === 'AUDIT_REQUIRED') query = query.eq('ray_baud_and_logs_enabled', false);

    const { data: rawProps, error } = await query;
    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 400 });
    }

    const propList = rawProps || [];
    const propIds = propList.map((p: any) => p.id);

    // 2. Fetch Organization Properties links
    let allOrgProps: any[] = [];
    if (propIds.length > 0) {
      const { data: opData } = await supabase
        .from('organization_properties')
        .select(`id, property_id, status, organization:organizations(id, name, email, phone, type), onboardings(id, status, target_date)`)
        .in('property_id', propIds);
      allOrgProps = opData || [];
    }

    // 3. Fetch Services linked via organization_property_services
    const opIds = allOrgProps.map((op: any) => op.id);
    let allServicesLinks: any[] = [];
    if (opIds.length > 0) {
      const { data: opsData } = await supabase
        .from('organization_property_services')
        .select('id, organization_property_id, service_id')
        .in('organization_property_id', opIds);
      allServicesLinks = opsData || [];
    }

    // 4. Fetch Services linked directly via services.property_id
    let directServices: any[] = [];
    if (propIds.length > 0) {
      const { data: directData } = await supabase
        .from('services')
        .select('id, property_id')
        .in('property_id', propIds)
        .neq('status', 'DISCONNECTED');
      directServices = directData || [];
    }

    // 5. Fetch Partners, Servers & Vendors
    const [{ data: partnersData }, { data: serversData }, { data: vendorsData }] = await Promise.all([
      supabase.from('partners').select('id, name, default_commission_rate, company_name'),
      db.from('servers').select('id, name, provider, status'),
      db.from('vendors').select('id, name, category, status'),
    ]);
    const allPartners = partnersData || [];
    const allServers = serversData || [];
    const allVendors = vendorsData || [];

    // 6. Fetch Data Circuits linked to properties
    let allDataCircuits: any[] = [];
    if (propIds.length > 0) {
      try {
        const { data: dcData } = await db
          .from('data_circuits')
          .select('*')
          .in('property_id', propIds)
          .neq('status', 'CANCELLED')
          .order('created_at', { ascending: false });
        allDataCircuits = dcData || [];
      } catch {
        allDataCircuits = [];
      }
    }

    // 7. Active portings to exclude from Properties until onboarded/completed
    const { data: activePortings } = await db
      .from('porting_requests')
      .select('organization_property_id, property_name')
      .not('status', 'in', '("COMPLETED","ONBOARDED")');

    const activeOpIds = new Set((activePortings || []).map((p: any) => p.organization_property_id).filter(Boolean));
    const activePortingNames = new Set((activePortings || []).map((p: any) => (p.property_name || '').toLowerCase().trim()).filter(Boolean));

    // 8. Map and combine
    let processed = propList.map((prop: any, idx: number) => {
      const matchingOps = allOrgProps.filter((op: any) => op.property_id === prop.id);
      const matchingOpIds = matchingOps.map((op: any) => op.id);
      const orgs = matchingOps.map((op: any) => op.organization).filter(Boolean);
      const primaryOrg = orgs[0] || null;

      const serviceIdSet = new Set<string>();
      allServicesLinks
        .filter((sl: any) => matchingOpIds.includes(sl.organization_property_id))
        .forEach((sl: any) => { if (sl.service_id) serviceIdSet.add(sl.service_id); });
      directServices
        .filter((ds: any) => ds.property_id === prop.id)
        .forEach((ds: any) => { if (ds.id) serviceIdSet.add(ds.id); });
      const dynamicServiceCount = serviceIdSet.size;

      const partnerObj = allPartners.find((pt: any) => pt.id === prop.partner_id) || null;
      const serverObj = allServers.find((sv: any) => sv.id === prop.server_id) || null;
      const vendorObj = allVendors.find((vn: any) => vn.id === prop.vendor_id) || null;

      const STAGE_MAP: Record<string, string> = {
        DRAFT: 'Draft Initialized',
        CONTRACT_SENT: 'Contract Sent',
        SIGNED: 'Contract Signed & Waiting for LOA',
        PORTING_WAITING: 'Contract Signed & Waiting for LOA',
        PORTING_SUBMITTED: 'Porting Submitted',
        SOF_WAITING: 'SOF Review',
        FOC_RECEIVED: 'FOC Confirmed',
        COMPLETED: 'Onboarded',
      };
      let stage = 'Draft Initialized';
      for (const op of matchingOps) {
        if (Array.isArray(op.onboardings) && op.onboardings.length > 0) {
          const onb = op.onboardings[0];
          if (onb?.status) {
            stage = STAGE_MAP[onb.status] || onb.status.replace(/_/g, ' ');
            break;
          }
        }
      }

      const gmName = prop.general_manager_name || prop.contact_person_name || 'N/A';
      const gmPhone = prop.general_manager_phone || prop.main_phone || 'N/A';
      const gmEmail = prop.general_manager_email || prop.contact_person_email || 'N/A';

      const isE911Verified = (prop.e911_status?.toUpperCase() === 'VERIFIED') || Boolean(prop.ray_baud_and_logs_enabled && prop.e911_status !== 'AUDIT_REQUIRED' && prop.e911_status !== 'PENDING');
      const isAssigned = Boolean(primaryOrg || orgs.length > 0);
      const propCircuits = allDataCircuits.filter((dc: any) => dc.property_id === prop.id);
      const primaryCircuit = propCircuits[0] || null;

      let resolvedConnectivityType: 'PORTED' | 'DATA_CIRCUITED' | 'BOTH' =
        prop.connectivity_type && ['PORTED', 'DATA_CIRCUITED', 'BOTH'].includes(prop.connectivity_type)
          ? prop.connectivity_type
          : 'PORTED';
      if (!primaryCircuit) {
        resolvedConnectivityType = 'PORTED';
      } else if (dynamicServiceCount > 0 && resolvedConnectivityType === 'PORTED') {
        resolvedConnectivityType = 'BOTH';
      }

      return {
        id: prop.id,
        code: `PR-${100 + idx}`,
        name: prop.name,
        base_price: prop.base_price ?? prop.monthly_price ?? null,
        monthly_price: prop.monthly_price ?? null,
        connectivity_type: resolvedConnectivityType,
        data_circuit: primaryCircuit,
        data_circuits: propCircuits,
        partner_id: prop.partner_id || null,
        partner_commission_override: prop.partner_commission_override ?? null,
        partner_name: partnerObj?.name || null,
        partner: partnerObj,
        server_id: prop.server_id || null,
        server_name: serverObj?.name || null,
        server: serverObj,
        vendor_id: prop.vendor_id || null,
        vendor_name: vendorObj?.name || null,
        vendor: vendorObj,
        address: prop.address,
        city: prop.city,
        state: prop.state,
        zip_code: prop.zip_code,
        country: prop.country || 'USA',
        main_phone: prop.main_phone,
        fax: prop.fax,
        contact_person_name: prop.contact_person_name,
        contact_person_email: prop.contact_person_email,
        general_manager_name: gmName,
        general_manager_phone: gmPhone,
        general_manager_email: gmEmail,
        ray_baud_and_logs_enabled: isE911Verified,
        status: isAssigned ? (prop.status || 'ACTIVE') : 'UNASSIGNED',
        is_assigned: isAssigned,
        organizations_count: orgs.length,
        organizations: orgs,
        primary_organization: primaryOrg,
        organization_name: primaryOrg?.name || 'Unassigned',
        organization_type: primaryOrg?.type || (orgs[0]?.type ?? 'GROUP'),
        org_property_id: matchingOps[0]?.id || null,
        org_links: matchingOps,
        services_count: dynamicServiceCount,
        onboarding_stage: stage,
        e911_status: isE911Verified ? 'VERIFIED' : 'AUDIT_REQUIRED',
        ray_baum_status: prop.ray_baum_status && String(prop.ray_baum_status).trim().toUpperCase() === 'ACTIVE' ? 'Active' : 'Inactive',
        onboarding_date: prop.onboarding_date || (prop.created_at ? prop.created_at.slice(0, 10) : null),
        billing_status: prop.billing_status || 'BILLING_PENDING',
        billed_date: prop.billed_date || (prop.billing_status === 'BILLING_DONE' ? (prop.onboarding_date || (prop.created_at ? prop.created_at.slice(0, 10) : null)) : null),
        attachments: prop.attachments || [],
        created_at: prop.created_at,
        updated_at: prop.updated_at || prop.created_at,
      };
    });

    // Exclude properties in active porting pipeline
    processed = processed.filter((p: any) => {
      const isLinkedToActivePorting = p.org_links?.some((op: any) => activeOpIds.has(op.id));
      if (isLinkedToActivePorting) return false;
      if (!p.is_assigned && activePortingNames.has((p.name || '').toLowerCase().trim())) return false;
      return true;
    });

    if (billingStatusFilter === 'BILLING_DONE') {
      processed = processed.filter((p: any) => (p.billing_status || 'BILLING_PENDING') === 'BILLING_DONE');
    } else if (billingStatusFilter === 'BILLING_PENDING') {
      processed = processed.filter((p: any) => (p.billing_status || 'BILLING_PENDING') === 'BILLING_PENDING');
    }

    if (rayBaumFilter === 'ACTIVE') {
      processed = processed.filter((p: any) => p.ray_baum_status === 'Active');
    } else if (rayBaumFilter === 'INACTIVE') {
      processed = processed.filter((p: any) => p.ray_baum_status === 'Inactive');
    }

    if (orgId && orgId !== 'ALL') {
      processed = processed.filter((p: any) =>
        p.organizations.some((o: any) => o.id === orgId) ||
        p.org_links?.some((ol: any) => ol.organization_id === orgId) ||
        p.primary_organization?.id === orgId
      );
    }

    if (status && status !== 'ALL') {
      const sUpper = status.toUpperCase();
      if (sUpper === 'UNASSIGNED') {
        processed = processed.filter((p: any) => !p.is_assigned || p.status === 'UNASSIGNED');
      } else {
        processed = processed.filter((p: any) => (p.status || '').toUpperCase() === sUpper);
      }
    }

    processed.sort((a: any, b: any) => {
      switch (sortBy) {
        case 'NAME_ASC': return a.name.localeCompare(b.name);
        case 'NAME_DESC': return b.name.localeCompare(a.name);
        case 'NEWEST': return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        case 'ORGS_DESC': return (b.organizations_count || 0) - (a.organizations_count || 0);
        case 'SERVICES_DESC': return (b.services_count || 0) - (a.services_count || 0);
        default: return a.name.localeCompare(b.name);
      }
    });

    const totalFiltered = processed.length;
    const totalPages = Math.ceil(totalFiltered / limit) || 1;
    const startIndex = (page - 1) * limit;
    const paginated = processed.slice(startIndex, startIndex + limit);

    return NextResponse.json({
      success: true,
      data: paginated,
      pagination: {
        totalCount: totalFiltered,
        totalPages,
        currentPage: page,
        limit,
      },
      metrics: {
        totalProperties: processed.length,
        e911VerifiedCount: processed.filter((p: any) => p.ray_baud_and_logs_enabled).length,
        totalServicesCount: processed.reduce((acc: number, p: any) => acc + (p.services_count || 0), 0),
        pendingOrInactiveCount: processed.filter((p: any) => p.status !== 'ACTIVE').length,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;
    const body = await request.json();

    const {
      name,
      organization_id,
      partner_id,
      partner_commission_override,
      server_id,
      vendor_id,
      address,
      city,
      state,
      zip_code,
      country,
      main_phone,
      fax,
      contact_person_name,
      contact_person_email,
      general_manager_name,
      general_manager_phone,
      general_manager_email,
      base_price,
      monthly_price,
      onboarding_date,
      ray_baud_and_logs_enabled,
      ray_baum_status,
      e911_status,
    } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: 'Property name is required.' }, { status: 400 });
    }

    if (!address || !city || !state || !zip_code) {
      return NextResponse.json({
        success: false,
        error: 'Complete street address, city, state, and zip code are required for E911 dispatch.',
      }, { status: 400 });
    }

    const isE911Verified =
      ray_baud_and_logs_enabled !== undefined
        ? Boolean(ray_baud_and_logs_enabled)
        : (e911_status === 'VERIFIED' || e911_status === 'ACTIVE');

    const resolvedRayBaum = ray_baum_status
      ? (String(ray_baum_status).trim().toUpperCase() === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE')
      : 'INACTIVE';
    const resolvedStatus = 'ACTIVE';

    const cleanPartnerId = partner_id && partner_id.trim() ? partner_id.trim() : null;
    const cleanServerId = server_id && String(server_id).trim() ? String(server_id).trim() : null;
    const cleanVendorId = vendor_id && String(vendor_id).trim() ? String(vendor_id).trim() : null;
    const cleanOverride =
      cleanPartnerId &&
      partner_commission_override !== null &&
      partner_commission_override !== '' &&
      partner_commission_override !== undefined &&
      !isNaN(Number(partner_commission_override))
        ? Number(partner_commission_override)
        : null;

    const resolvedOnboardingDate =
      onboarding_date && String(onboarding_date).trim()
        ? String(onboarding_date).trim()
        : new Date().toISOString().slice(0, 10);

    const propInsertPayload: Record<string, any> = {
      name: name.trim(),
      address: address.trim(),
      city: city.trim(),
      state: state.trim(),
      zip_code: zip_code.trim(),
      country: country?.trim() || 'USA',
      main_phone: main_phone?.trim() || null,
      fax: fax?.trim() || null,
      contact_person_name: contact_person_name?.trim() || null,
      contact_person_email: contact_person_email?.trim() || null,
      general_manager_name: general_manager_name?.trim() || null,
      general_manager_phone: general_manager_phone?.trim() || null,
      general_manager_email: general_manager_email?.trim() || null,
      base_price: base_price !== null && base_price !== '' && base_price !== undefined ? Number(base_price) : (monthly_price !== null && monthly_price !== '' && monthly_price !== undefined ? Number(monthly_price) : 0),
      monthly_price: monthly_price === null || monthly_price === '' || monthly_price === undefined ? (base_price !== null && base_price !== '' && base_price !== undefined ? Number(base_price) : 0) : Number(monthly_price),
      onboarding_date: resolvedOnboardingDate,
      partner_id: cleanPartnerId,
      partner_commission_override: cleanOverride,
      server_id: cleanServerId,
      vendor_id: cleanVendorId,
      ray_baud_and_logs_enabled: isE911Verified,
      ray_baum_status: resolvedRayBaum,
      billing_status: body.billing_status || 'BILLING_PENDING',
      billed_date:
        body.billing_status === 'BILLING_DONE'
          ? (body.billed_date && String(body.billed_date).trim()
              ? String(body.billed_date).trim()
              : resolvedOnboardingDate || new Date().toISOString().slice(0, 10))
          : null,
      default_pbx_server_id: [1, 2, 3].includes(Number(body.default_pbx_server_id))
        ? Number(body.default_pbx_server_id)
        : 1,
      status: resolvedStatus,
    };

    let { data: newProp, error: propErr } = await db
      .from('properties')
      .insert(propInsertPayload)
      .select()
      .single();

    if (propErr && propErr.message && (propErr.message.includes('billed_date') || propErr.message.includes('server_id') || propErr.message.includes('vendor_id') || propErr.message.includes('default_pbx_server_id'))) {
      if (propErr.message.includes('billed_date')) delete propInsertPayload.billed_date;
      if (propErr.message.includes('server_id')) delete propInsertPayload.server_id;
      if (propErr.message.includes('vendor_id')) delete propInsertPayload.vendor_id;
      if (propErr.message.includes('default_pbx_server_id')) delete propInsertPayload.default_pbx_server_id;
      const retry = await db
        .from('properties')
        .insert(propInsertPayload)
        .select()
        .single();
      newProp = retry.data;
      propErr = retry.error;
    }

    if (propErr) {
      return NextResponse.json({ success: false, error: propErr.message }, { status: 400 });
    }

    let orgName = 'Unassigned';
    if (organization_id) {
      const { data: org } = await db.from('organizations').select('name').eq('id', organization_id).maybeSingle();
      if (org) orgName = org.name;

      const { data: newOp } = await db
        .from('organization_properties')
        .insert({ organization_id, property_id: newProp.id, status: 'ACTIVE' })
        .select('id')
        .single();

      if (newOp) {
        await db.from('onboardings').insert({
          organization_property_id: newOp.id,
          status: 'COMPLETED',
          completed_at: `${resolvedOnboardingDate}T12:00:00.000Z`,
          target_date: resolvedOnboardingDate,
        });

        await db.from('e911_records').insert({
          organization_property_id: newOp.id,
          emergency_address: `${address.trim()}, ${city.trim()}, ${state.trim()} ${zip_code.trim()}`,
          status: isE911Verified ? 'VERIFIED' : 'PENDING',
          verified_at: isE911Verified ? new Date().toISOString() : null,
        });
      }
    }

    await logAuditEvent({
      action: 'PROPERTY_CREATED',
      entity_type: 'PROPERTY',
      entity_id: newProp.id,
      entity_name: newProp.name,
      changes: {
        name: newProp.name,
        address: newProp.address,
        city: newProp.city,
        state: newProp.state,
        zip_code: newProp.zip_code,
        organization_id,
        organization_name: orgName,
        status: newProp.status,
        e911_status: isE911Verified ? 'VERIFIED' : 'AUDIT_REQUIRED',
        ray_baum_status: resolvedRayBaum,
      },
    });

    return NextResponse.json({ success: true, data: newProp });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
