export interface MergedOrgPerson {
  id: string;
  profile_id?: string | null;
  name: string;
  email: string;
  phone: string;
  role: string;
  is_primary: boolean;
  is_member: boolean;
  status: string;
  created_at?: string;
}

interface RawOrgContact {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role?: string | null;
  is_primary?: boolean | null;
  created_at?: string;
}

interface RawOrgMember {
  id: string;
  role?: string | null;
  status?: string | null;
  created_at?: string;
  profile?:
    | {
        id?: string;
        full_name?: string | null;
        email?: string | null;
        phone_number?: string | null;
        status?: string | null;
      }
    | Array<{
        id?: string;
        full_name?: string | null;
        email?: string | null;
        phone_number?: string | null;
        status?: string | null;
      }>
    | null;
}

interface FallbackOrg {
  id: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  created_at?: string;
}

/**
 * Combines direct organization_contacts and portal organization_members into a
 * deduplicated list (by lowercase email) so admin views show everyone in the org.
 */
export function mergeOrgPeople(
  orgContacts: RawOrgContact[] = [],
  orgMembers: RawOrgMember[] = [],
  fallbackOrg?: FallbackOrg | null
): MergedOrgPerson[] {
  const merged: MergedOrgPerson[] = [];
  const seenEmails = new Set<string>();

  for (const oc of orgContacts) {
    const email = oc.email?.trim() || '—';
    const normalizedEmail = email !== '—' ? email.toLowerCase() : '';
    if (normalizedEmail) {
      seenEmails.add(normalizedEmail);
    }

    merged.push({
      id: oc.id,
      profile_id: null,
      name: oc.name,
      email,
      phone: oc.phone || '—',
      role: oc.role || 'Contact',
      is_primary: Boolean(oc.is_primary),
      is_member: false,
      status: 'ACTIVE',
      created_at: oc.created_at,
    });
  }

  for (const m of orgMembers) {
    const prof = Array.isArray(m.profile) ? m.profile[0] : m.profile;
    const email = prof?.email?.trim() || '—';
    const normalizedEmail = email !== '—' ? email.toLowerCase() : '';

    if (normalizedEmail && seenEmails.has(normalizedEmail)) {
      continue;
    }
    if (normalizedEmail) {
      seenEmails.add(normalizedEmail);
    }

    const fallbackName = normalizedEmail ? normalizedEmail.split('@')[0] : 'Team Member';
    merged.push({
      id: `member-${m.id}`,
      profile_id: prof?.id || null,
      name: prof?.full_name?.trim() || fallbackName,
      email,
      phone: prof?.phone_number || '—',
      role: m.role === 'ADMIN' ? 'Client Admin' : 'Client Member',
      is_primary: false,
      is_member: true,
      status: m.status || prof?.status || 'ACTIVE',
      created_at: m.created_at,
    });
  }

  if (merged.length === 0 && fallbackOrg?.email) {
    merged.push({
      id: `org-contact-default-${fallbackOrg.id}`,
      profile_id: null,
      name: `${fallbackOrg.name || 'Organization'} Contact`,
      email: fallbackOrg.email,
      phone: fallbackOrg.phone || '—',
      role: 'Primary Contact',
      is_primary: true,
      is_member: false,
      status: 'ACTIVE',
      created_at: fallbackOrg.created_at,
    });
  }

  merged.sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0));
  return merged;
}
