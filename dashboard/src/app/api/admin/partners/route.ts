import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logAuditEvent } from '@/lib/audit/logger';
import { sendInviteEmail } from '@/lib/email/mailer';
import { getAppBaseUrl } from '@/lib/utils/url';
import crypto from 'crypto';

export async function GET(request: NextRequest) {
  try {
    const supabase = createAdminClient() || (await createClient());
    const { searchParams } = new URL(request.url);

    const search = searchParams.get('search')?.trim().toLowerCase() || '';
    const status = searchParams.get('status') || 'ALL';

    let query = supabase.from('partners').select('*').order('created_at', { ascending: false });

    if (status !== 'ALL') {
      query = query.eq('status', status);
    }

    const { data: partnersData, error: partnersErr } = await query;

    if (partnersErr) {
      return NextResponse.json({
        success: true,
        data: [],
        metrics: { totalPartners: 0, activePartners: 0, totalCommissionPayout: 0, assignedPropertiesCount: 0 },
      });
    }

    const partners = partnersData || [];

    // Fetch all properties with partner_id assigned
    const { data: propsData } = await supabase
      .from('properties')
      .select('id, name, monthly_price, partner_id, partner_commission_override, status');

    const allProps = propsData || [];

    // Fetch pending invitations for partners
    const { data: invitesData } = await supabase
      .from('invitations')
      .select('id, email, token_hash, status, expires_at, target_app_role, invite_type')
      .eq('target_app_role', 'PARTNER')
      .order('created_at', { ascending: false });

    const allInvites = invitesData || [];

    // Map properties and calculations per partner
    const enriched = partners.map((partner: any) => {
      const assignedProps = allProps.filter((p: any) => p.partner_id === partner.id);
      const activeProps = assignedProps.filter((p: any) => p.status === 'ACTIVE' || p.status === 'ONBOARDED' || p.status === 'COMPLETED');

      const monthlyGross = assignedProps.reduce((sum: number, p: any) => sum + Number(p.monthly_price || 0), 0);

      const estimatedCommission = assignedProps.reduce((sum: number, p: any) => {
        const rate =
          p.partner_commission_override !== null && p.partner_commission_override !== undefined
            ? Number(p.partner_commission_override)
            : Number(partner.default_commission_rate || 10);
        return sum + Number(p.monthly_price || 0) * (rate / 100);
      }, 0);

      const pendingInvite = allInvites.find(
        (inv: any) => inv.email?.toLowerCase() === partner.email?.toLowerCase() && inv.status === 'PENDING'
      );

      const hasCustomOverride = assignedProps.some(
        (p: any) =>
          p.partner_commission_override !== null &&
          p.partner_commission_override !== undefined &&
          p.partner_commission_override !== ''
      );

      let effectiveShareRate = Number(partner.default_commission_rate || 10);
      let shareDisplay = `${partner.default_commission_rate || 10}%`;

      if (assignedProps.length === 1) {
        const p = assignedProps[0];
        if (
          p.partner_commission_override !== null &&
          p.partner_commission_override !== undefined &&
          p.partner_commission_override !== ''
        ) {
          effectiveShareRate = Number(p.partner_commission_override);
          shareDisplay = `${Number(p.partner_commission_override)}%`;
        }
      } else if (assignedProps.length > 1) {
        const rates = assignedProps.map((p: any) =>
          p.partner_commission_override !== null &&
          p.partner_commission_override !== undefined &&
          p.partner_commission_override !== ''
            ? Number(p.partner_commission_override)
            : Number(partner.default_commission_rate || 10)
        );
        const unique = Array.from(new Set(rates));
        if (unique.length === 1) {
          effectiveShareRate = unique[0];
          shareDisplay = `${unique[0]}%`;
        } else {
          const minRate = Math.min(...rates);
          const maxRate = Math.max(...rates);
          shareDisplay = `${minRate}% - ${maxRate}%`;
          effectiveShareRate =
            monthlyGross > 0
              ? Math.round((estimatedCommission / monthlyGross) * 100 * 10) / 10
              : Number(partner.default_commission_rate || 10);
        }
      }

      return {
        ...partner,
        total_properties_count: assignedProps.length,
        active_properties_count: assignedProps.length,
        monthly_gross_revenue: monthlyGross,
        monthly_commission_estimated: estimatedCommission,
        effective_share_rate: effectiveShareRate,
        share_display: shareDisplay,
        has_custom_override: hasCustomOverride,
        has_pending_invite: Boolean(pendingInvite),
      };
    });

    let filtered = enriched;
    if (search) {
      filtered = enriched.filter(
        (p: any) =>
          p.name?.toLowerCase().includes(search) ||
          p.email?.toLowerCase().includes(search) ||
          p.company_name?.toLowerCase().includes(search) ||
          p.phone?.toLowerCase().includes(search)
      );
    }

    const metrics = {
      totalPartners: enriched.length,
      activePartners: enriched.filter((p: any) => p.status === 'ACTIVE').length,
      totalCommissionPayout: enriched.reduce((sum: number, p: any) => sum + p.monthly_commission_estimated, 0),
      assignedPropertiesCount: enriched.reduce((sum: number, p: any) => sum + p.active_properties_count, 0),
    };

    return NextResponse.json({
      success: true,
      data: filtered,
      metrics,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient() || (await createClient());
    const body = await request.json();

    const { name, email, phone, company_name, default_commission_rate, default_data_circuit_commission_rate, status, notes } = body;

    if (!name || !name.trim()) {
      return NextResponse.json({ success: false, error: 'Partner name is required.' }, { status: 400 });
    }
    if (!email || !email.trim()) {
      return NextResponse.json({ success: false, error: 'Partner email is required.' }, { status: 400 });
    }

    const cleanEmail = email.trim().toLowerCase();

    // 1. Insert or update partner in partners table
    const insertPartnerPayload: Record<string, any> = {
      name: name.trim(),
      email: cleanEmail,
      phone: phone ? phone.trim() : null,
      company_name: company_name ? company_name.trim() : null,
      default_commission_rate: default_commission_rate !== undefined ? Number(default_commission_rate) : 10.0,
      default_data_circuit_commission_rate:
        default_data_circuit_commission_rate !== undefined ? Number(default_data_circuit_commission_rate) : 0.0,
      status: status || 'ACTIVE',
      notes: notes ? notes.trim() : null,
    };

    let { data: newPartner, error: createErr } = await supabase
      .from('partners')
      .insert(insertPartnerPayload)
      .select()
      .single();

    if (createErr?.message?.includes('default_data_circuit_commission_rate')) {
      delete insertPartnerPayload.default_data_circuit_commission_rate;
      const retry = await supabase.from('partners').insert(insertPartnerPayload).select().single();
      newPartner = retry.data;
      createErr = retry.error;
    }

    if (createErr) {
      return NextResponse.json({ success: false, error: createErr.message }, { status: 400 });
    }

    // 2. Generate secure random invitation token for partner
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // Invalidate any existing pending invites for this email
    await supabase
      .from('invitations')
      .update({ status: 'REVOKED', updated_at: new Date().toISOString() })
      .eq('email', cleanEmail)
      .eq('status', 'PENDING');

    // Create invitation record in DB
    const { data: inviteRecord, error: inviteErr } = await supabase
      .from('invitations')
      .insert({
        email: cleanEmail,
        token_hash: tokenHash,
        invite_type: 'INTERNAL_TEAM',
        target_app_role: 'PARTNER',
        organization_id: null,
        status: 'PENDING',
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      })
      .select()
      .maybeSingle();

    if (inviteErr) {
      console.error('Partner invitation creation error:', inviteErr);
    }

    const origin = getAppBaseUrl(request);
    const inviteUrl = `${origin}/invite/partner/${rawToken}`;

    // Dispatch invite email to partner
    const emailResult = await sendInviteEmail({
      recipientEmail: cleanEmail,
      inviteUrl,
      inviteType: 'PARTNER',
      roleName: 'Channel Partner',
      partnerName: newPartner.name,
      invitedByName: 'AAA Data Solutions Management',
    });

    await logAuditEvent({
      action: 'PARTNER_CREATED',
      entity_type: 'PARTNER',
      entity_id: newPartner.id,
      entity_name: newPartner.name,
      changes: { ...newPartner, invite_created: Boolean(inviteRecord), email_sent: emailResult.success },
    });

    return NextResponse.json({
      success: true,
      data: newPartner,
      inviteUrl,
      rawToken,
      emailSent: emailResult.success,
      emailSkipped: emailResult.skipped,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message || 'Internal server error' }, { status: 500 });
  }
}
