import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export async function GET() {
  try {
    const supabase = await createClient();
    const adminClient = createAdminClient();
    const db = adminClient || supabase;

    const {
      data: { user },
      error: authErr,
    } = await supabase.auth.getUser();

    if (authErr || !user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    // Resolve user profile & organization membership
    const { data: profile } = await db
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    const { data: member } = await db
      .from('organization_members')
      .select('*, organization:organizations(*)')
      .eq('profile_id', user.id)
      .maybeSingle();

    const orgId = member?.organization_id;

    if (!orgId) {
      // Return empty/placeholder telemetry if org is pending setup
      return NextResponse.json({
        success: true,
        data: {
          organization: member?.organization || null,
          metrics: {
            propertiesCount: 0,
            servicesCount: 0,
            activeOnboardingsCount: 0,
            activePortingCount: 0,
            openTicketsCount: 0,
            ticketsInLast24Hours: 0,
          },
          attentionRequired: [],
          upcomingDeadlines: [],
          onboardingProgress: [],
          recentActivity: [],
          ticketAnalytics: {
            open: 0,
            inProgress: 0,
            waitingOnClient: 0,
            resolved: 0,
            closed: 0,
            resolutionRate: '100%',
          },
        },
      });
    }

    // 1. Fetch Organization Properties
    const { data: orgProps } = await db
      .from('organization_properties')
      .select('id, property:properties(*)')
      .eq('organization_id', orgId);

    const orgPropIds = (orgProps || []).map((op) => op.id);
    const propertiesList = (orgProps || []).map((op) => op.property).filter(Boolean);
    const propertiesCount = propertiesList.length;

    // 2. Fetch Services Count
    let servicesCount = 0;
    if (orgPropIds.length > 0) {
      const { data: servs } = await db
        .from('organization_property_services')
        .select('id, did_count')
        .in('organization_property_id', orgPropIds);

      const totalDids = (servs || []).reduce((acc, s) => acc + (Number(s.did_count) || 1), 0);
      servicesCount = totalDids > 0 ? totalDids : (servs || []).length;
    }

    // 3. Fetch Onboardings
    let activeOnboardingsCount = 0;
    let onboardingRecords: any[] = [];
    if (orgPropIds.length > 0) {
      const { data: onbs } = await db
        .from('onboardings')
        .select('*, organization_property:organization_properties(property:properties(name))')
        .in('organization_property_id', orgPropIds)
        .order('created_at', { ascending: false });

      onboardingRecords = onbs || [];
      activeOnboardingsCount = onboardingRecords.filter(
        (o) => o.status !== 'COMPLETED' && o.status !== 'DRAFT'
      ).length;
    }

    // 4. Fetch Porting Requests
    let activePortingCount = 0;
    let portingRecords: any[] = [];
    let portingQuery = db
      .from('porting_requests')
      .select('*, organization_property:organization_properties(property:properties(name))')
      .order('created_at', { ascending: false });

    if (orgPropIds.length > 0) {
      portingQuery = portingQuery.or(`organization_id.eq.${orgId},organization_property_id.in.(${orgPropIds.join(',')})`);
    } else {
      portingQuery = portingQuery.eq('organization_id', orgId);
    }

    const { data: ports, error: portErr } = await portingQuery;
    if (portErr) {
      console.error('Overview porting query error:', portErr);
      const { data: fallbackPorts } = await db
        .from('porting_requests')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false });
      portingRecords = fallbackPorts || [];
    } else {
      portingRecords = ports || [];
    }

    activePortingCount = portingRecords.filter(
      (p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED' && p.status !== 'REJECTED'
    ).length;

    // Count unique properties in porting
    const portingPropertyIds = new Set<string>();
    portingRecords.forEach((pr: any) => {
      const propId =
        pr.property_id ||
        pr.organization_property?.property_id ||
        pr.organization_property?.property?.id ||
        pr.organization_property_id;
      if (propId) {
        portingPropertyIds.add(propId);
      }
    });
    const portingPropertiesCount = portingPropertyIds.size > 0 ? portingPropertyIds.size : portingRecords.length;

    // 5. Fetch Support Tickets
    let openTicketsCount = 0;
    let ticketsInLast24Hours = 0;
    let ticketsList: any[] = [];
    const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    if (orgPropIds.length > 0) {
      const { data: tickets } = await db
        .from('tickets')
        .select('*, creator:profiles!tickets_created_by_fkey(full_name), org_property:organization_properties(property:properties(name))')
        .in('organization_property_id', orgPropIds)
        .order('created_at', { ascending: false });

      ticketsList = tickets || [];
      openTicketsCount = ticketsList.filter(
        (t) => t.status === 'OPEN' || t.status === 'IN_PROGRESS' || t.status === 'WAITING_ON_CLIENT'
      ).length;
      ticketsInLast24Hours = ticketsList.filter((t) => t.created_at >= oneDayAgo).length;
    }

    // 6. Build Attention Required Queue (Urgent Tickets, Scheduled Cutovers, Active Call Forwarding)
    const attentionRequired: any[] = [];

    const urgentTickets = ticketsList.filter((t) => t.priority === 'URGENT' && t.status !== 'CLOSED' && t.status !== 'RESOLVED');
    if (urgentTickets.length > 0) {
      attentionRequired.push({
        id: 'urgent-tickets',
        severity: 'CRITICAL',
        title: `${urgentTickets.length} urgent support ticket${urgentTickets.length > 1 ? 's' : ''} pending`,
        description: 'High-priority voice service request requires engineering attention.',
        actionLabel: 'View Tickets →',
        actionHref: '/dashboard/tickets',
      });
    }

    const focDuePorting = portingRecords.filter((p) => p.status === 'FOC_RECEIVED');
    if (focDuePorting.length > 0) {
      attentionRequired.push({
        id: 'port-foc',
        severity: 'WARNING',
        title: `${focDuePorting.length} carrier cutover${focDuePorting.length > 1 ? 's' : ''} scheduled`,
        description: 'Firm Order Commitment (FOC) confirmed. Number porting window active.',
        actionLabel: 'View Cutover →',
        actionHref: '/dashboard/porting',
      });
    }

    // 7. Call Forwarding ON Status for Organization DIDs (non-blocking)
    const propNameById = new Map<string, string>();
    const propIds: string[] = [];
    (orgProps || []).forEach((op: any) => {
      const p = Array.isArray(op.property) ? op.property[0] : op.property;
      if (p?.id) {
        propIds.push(p.id);
        propNameById.set(p.id, p.name || 'Property');
      }
    });

    try {
      const seenSvcIds = new Set<string>();
      const cfServices: Array<{ svc: any; propName: string }> = [];

      if (orgPropIds.length > 0) {
        const { data: opSvcs } = await db
          .from('organization_property_services')
          .select(`
            organization_property:organization_properties(property_id, property:properties(name)),
            service:services(*)
          `)
          .in('organization_property_id', orgPropIds);

        (opSvcs || []).forEach((row: any) => {
          const s = Array.isArray(row.service) ? row.service[0] : row.service;
          if (!s?.id || seenSvcIds.has(s.id)) return;
          if (s.status === 'DISCONNECTED' || s.status === 'INACTIVE') return;
          const op = Array.isArray(row.organization_property) ? row.organization_property[0] : row.organization_property;
          const p = Array.isArray(op?.property) ? op.property[0] : op?.property;
          const pName = p?.name || propNameById.get(op?.property_id || s.property_id) || 'Property';
          seenSvcIds.add(s.id);
          cfServices.push({ svc: s, propName: pName });
        });
      }

      if (propIds.length > 0) {
        const { data: directSvcs } = await db
          .from('services')
          .select('*')
          .in('property_id', propIds);

        (directSvcs || []).forEach((s: any) => {
          if (!s?.id || seenSvcIds.has(s.id)) return;
          if (s.status === 'DISCONNECTED' || s.status === 'INACTIVE') return;
          seenSvcIds.add(s.id);
          cfServices.push({ svc: s, propName: propNameById.get(s.property_id) || 'Property' });
        });
      }

      cfServices.forEach(({ svc, propName }) => {
        const didLabel = svc.phone_number || svc.normalized_did || svc.service_name || 'DID';
        const isOn = svc.call_forwarding_state === 'ON';
        if (!isOn) return;

        const targets = Array.isArray(svc.active_forwarding_numbers) ? svc.active_forwarding_numbers : [];
        const destSummary =
          targets.length > 1
            ? `${targets[0]?.number || ''} (+${targets.length - 1} more)`
            : targets[0]?.number || svc.call_forwarding_destination || '';

        attentionRequired.push({
          id: `cf-on-${svc.id}`,
          severity: 'ATTENTION',
          title: `Call Forwarding ON for ${didLabel}`,
          description: `${propName}${destSummary ? ` • Forwarding active → ${destSummary}` : ' • Forwarding active'}`,
          actionLabel: 'Manage →',
          actionHref: '/dashboard/call-forwarding',
        });
      });
    } catch {
      // Non-blocking if PBX call forwarding columns are not yet present
    }

    // Build Upcoming Deadlines (last 3 properties currently under porting)
    const upcomingDeadlines: any[] = [];
    const seenPortingProps = new Set<string>();
    portingRecords
      .filter((item) => {
        const st = (item.status || '').toUpperCase();
        return (
          Boolean(item.target_date) &&
          st !== 'COMPLETED' &&
          st !== 'ONBOARDED' &&
          st !== 'CANCELLED' &&
          st !== 'REJECTED'
        );
      })
      .filter((item) => {
        const propKey =
          item.property_id ||
          item.organization_property?.property?.id ||
          item.organization_property_id ||
          item.id;
        if (seenPortingProps.has(propKey)) return false;
        seenPortingProps.add(propKey);
        return true;
      })
      .slice(0, 3)
      .forEach((item, idx) => {
        const propName =
          item.organization_property?.property?.name ||
          (item.property_id ? propNameById.get(item.property_id) : null) ||
          'Property Location';
        const dateObj = new Date(item.target_date);
        const month = dateObj.toLocaleString('en-US', { month: 'short' }).toUpperCase();
        const day = dateObj.getDate().toString();

        upcomingDeadlines.push({
          id: `dl-${item.id || idx}`,
          month,
          day,
          propertyName: propName,
          stage: item.status?.replace(/_/g, ' ') || 'In Progress',
          type: 'Porting',
        });
      });

    // Build Ticket Analytics
    const ticketStats = {
      open: ticketsList.filter((t) => t.status === 'OPEN').length,
      inProgress: ticketsList.filter((t) => t.status === 'IN_PROGRESS').length,
      waitingOnClient: ticketsList.filter((t) => t.status === 'WAITING_ON_CLIENT').length,
      resolved: ticketsList.filter((t) => t.status === 'RESOLVED').length,
      closed: ticketsList.filter((t) => t.status === 'CLOSED').length,
      resolutionRate:
        ticketsList.length > 0
          ? `${Math.round(
              ((ticketsList.filter((t) => t.status === 'RESOLVED' || t.status === 'CLOSED').length) /
                ticketsList.length) *
                100
            )}%`
          : '0%',
    };

    // Fetch Recent Activity Audit Logs
    const { data: activityLogs } = await db
      .from('audit_logs')
      .select('*')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false })
      .limit(6);

    return NextResponse.json({
      success: true,
      data: {
        organization: member.organization,
        profile,
        metrics: {
          propertiesCount,
          servicesCount,
          activeOnboardingsCount,
          activePortingCount,
          portingPropertiesCount,
          openTicketsCount,
          ticketsInLast24Hours,
        },
        attentionRequired,
        upcomingDeadlines,
        onboardingProgress: onboardingRecords.slice(0, 4),
        ticketAnalytics: ticketStats,
        recentActivity: activityLogs || [],
      },
    });
  } catch (err: any) {
    console.error('Client Overview API error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Failed to fetch overview data' },
      { status: 500 }
    );
  }
}
