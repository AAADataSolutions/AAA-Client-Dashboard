'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { PhoneCall, FileText, Loader2, CheckCircle2 } from 'lucide-react';
import { PropertyRecord } from '@/store/slices/propertiesSlice';
import { DrawerTabType } from './types';
import { BlacklistManagerPanel } from '@/components/pbx/BlacklistManagerPanel';
import { ConfigureForwardingModal } from '@/app/admin/call-forwarding/_components/ConfigureForwardingModal';
import {
  CallForwardingItem,
  ForwardingTarget,
  SavedContact,
} from '@/app/admin/call-forwarding/_components/types';

interface PropertyMasterDrawerTab6PbxProps {
  drawerTab: DrawerTabType;
  selectedPropForDrawer: PropertyRecord;
  propertyDrawerData: any;
  onDataChanged?: () => void;
}

export function PropertyMasterDrawerTab6Pbx({
  drawerTab,
  selectedPropForDrawer,
  propertyDrawerData,
  onDataChanged,
}: PropertyMasterDrawerTab6PbxProps) {
  const [loadingServiceId, setLoadingServiceId] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<CallForwardingItem | null>(null);
  const [modalServerId, setModalServerId] = useState<1 | 2 | 3>(1);
  const [modalUsername, setModalUsername] = useState('');
  const [modalTargets, setModalTargets] = useState<ForwardingTarget[]>([
    { name: 'General Manager', number: '' },
  ]);
  const [newContactName, setNewContactName] = useState('');
  const [newContactNumber, setNewContactNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshingLive, setRefreshingLive] = useState(false);
  const [toast, setToast] = useState<{
    title: string;
    message: string;
    type: 'success' | 'error';
  } | null>(null);

  if (drawerTab !== 'CALL_FORWARDING') return null;

  const showToast = (
    title: string,
    message: string,
    type: 'success' | 'error' = 'success'
  ) => {
    setToast({ title, message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const applyItemToModal = (item: CallForwardingItem) => {
    setSelectedItem(item);
    setModalServerId(item.pbx_server_id || 1);
    setModalUsername(item.portal_username || 'admin@activetelephones.com');
    if (item.active_forwarding_numbers && item.active_forwarding_numbers.length > 0) {
      setModalTargets(
        item.active_forwarding_numbers.map((t) => ({
          name: t.name || 'Contact',
          number: t.number || '',
        }))
      );
    } else if (item.saved_contacts && item.saved_contacts.length > 0) {
      setModalTargets([
        {
          name: item.saved_contacts[0].name,
          number: item.saved_contacts[0].phone_number,
        },
      ]);
    } else {
      setModalTargets([{ name: 'General Manager', number: '' }]);
    }
    setNewContactName('');
    setNewContactNumber('');
  };

  const handleOpenConfigureModal = async (svc: any) => {
    try {
      setLoadingServiceId(svc.id);
      const res = await fetch(
        `/api/admin/call-forwarding?property_id=${encodeURIComponent(
          selectedPropForDrawer.id
        )}`
      );
      const json = await res.json();
      const list: CallForwardingItem[] = json?.success ? json.data || [] : [];
      const matched = list.find(
        (item) =>
          item.id === svc.id ||
          (svc.normalized_did && item.normalized_did === svc.normalized_did) ||
          (svc.did_number && item.phone_number === svc.did_number)
      );

      if (matched) {
        applyItemToModal(matched);
        return;
      }

      const fallbackServerId = ((svc.pbx_server_id as 1 | 2 | 3) ||
        (selectedPropForDrawer as any).default_pbx_server_id ||
        1) as 1 | 2 | 3;
      const phone = svc.did_number || svc.phone_number || svc.normalized_did || svc.service_name || '';
      const org = propertyDrawerData?.organization;
      applyItemToModal({
        id: svc.id,
        custom_service_id: svc.custom_service_id || '',
        service_name: svc.service_name || '',
        phone_number: phone,
        normalized_did: svc.normalized_did || phone,
        service_type: svc.service_type || 'Voice',
        status: svc.status || 'ACTIVE',
        property_id: selectedPropForDrawer.id,
        property_name: selectedPropForDrawer.name,
        property_location: [selectedPropForDrawer.city, selectedPropForDrawer.state]
          .filter(Boolean)
          .join(', '),
        organization_id: org?.id || selectedPropForDrawer.organization_id || null,
        organization_name: org?.name || selectedPropForDrawer.organization_name || 'Unassigned',
        portal_username: org?.portal_username || 'admin@activetelephones.com',
        pbx_server_id: fallbackServerId,
        pbx_server_label: `PBX Server #${fallbackServerId}`,
        portal_did_synced: Boolean(svc.portal_did_synced),
        call_forwarding_state: svc.call_forwarding_state === 'ON' ? 'ON' : 'OFF',
        active_forwarding_numbers: Array.isArray(svc.active_forwarding_numbers)
          ? svc.active_forwarding_numbers
          : [],
        saved_contacts: [],
        forwarding_updated_at: svc.forwarding_updated_at || '',
      });
    } catch (err: any) {
      showToast('Error', err.message || 'Failed to load call forwarding details', 'error');
    } finally {
      setLoadingServiceId(null);
    }
  };

  const handleToggleSavedContactIntoTargets = (contact: SavedContact) => {
    const cleanNum = contact.phone_number.replace(/[^0-9]/g, '');
    const exists = modalTargets.some(
      (t) => t.number.replace(/[^0-9]/g, '') === cleanNum
    );
    if (exists) {
      const remaining = modalTargets.filter(
        (t) => t.number.replace(/[^0-9]/g, '') !== cleanNum
      );
      setModalTargets(remaining.length > 0 ? remaining : [{ name: '', number: '' }]);
    } else {
      const nonEmpty = modalTargets.filter((t) => t.number.trim() !== '');
      setModalTargets([
        ...nonEmpty,
        { name: contact.name, number: contact.phone_number },
      ]);
    }
  };

  const handleEnableForwarding = async () => {
    if (!selectedItem) return;
    const validTargets = modalTargets.filter((t) => t.number.trim().length > 0);
    if (validTargets.length === 0) {
      showToast(
        'Missing Destination',
        'Please enter or select at least one destination phone number.',
        'error'
      );
      return;
    }
    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/call-forwarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'forward_on',
          service_id: selectedItem.id,
          organization_id: selectedItem.organization_id,
          property_id: selectedItem.property_id,
          property_name: selectedItem.property_name,
          username: modalUsername,
          did: selectedItem.normalized_did || selectedItem.phone_number,
          server_id: modalServerId,
          forwarding_numbers: validTargets,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to enable call forwarding');
      }
      showToast(
        'Forwarding Enabled (ON)',
        json.message || `Forwarding active for ${selectedItem.phone_number}`
      );
      setSelectedItem(null);
      onDataChanged?.();
    } catch (err: any) {
      showToast('Error', err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDisableForwarding = async (targetItem?: CallForwardingItem) => {
    const item = targetItem || selectedItem;
    if (!item) return;
    try {
      setSubmitting(true);
      const res = await fetch('/api/admin/call-forwarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'forward_off',
          service_id: item.id,
          organization_id: item.organization_id,
          property_id: item.property_id,
          username: targetItem ? item.portal_username : modalUsername,
          did: item.normalized_did || item.phone_number,
          server_id: targetItem ? item.pbx_server_id : modalServerId,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to disable call forwarding');
      }
      showToast(
        'Forwarding Disabled (OFF)',
        json.message || `Normal PBX routing restored for ${item.phone_number}`
      );
      if (!targetItem) setSelectedItem(null);
      onDataChanged?.();
    } catch (err: any) {
      showToast('Error', err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshLiveStatus = async () => {
    if (!selectedItem) return;
    try {
      setRefreshingLive(true);
      const res = await fetch('/api/admin/call-forwarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'refresh_status',
          service_id: selectedItem.id,
          organization_id: selectedItem.organization_id,
          property_id: selectedItem.property_id,
          username: modalUsername,
          did: selectedItem.normalized_did || selectedItem.phone_number,
          server_id: modalServerId,
        }),
      });
      const json = await res.json();
      if (json.success) {
        showToast(
          'PBX Status Synced',
          `Live status retrieved from ${selectedItem.pbx_server_label}.`
        );
        onDataChanged?.();
      }
    } catch (err: any) {
      showToast('Sync Error', err.message || 'Failed to query PBX status', 'error');
    } finally {
      setRefreshingLive(false);
    }
  };

  const handleSaveNewContact = async () => {
    if (
      !selectedItem?.organization_id ||
      !newContactName.trim() ||
      !newContactNumber.trim()
    ) {
      showToast(
        'Missing Fields',
        'Enter a contact label and phone number (requires an assigned Organization).',
        'error'
      );
      return;
    }
    try {
      const res = await fetch('/api/admin/call-forwarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_contact',
          organization_id: selectedItem.organization_id,
          property_id: selectedItem.property_id,
          contact_name: newContactName.trim(),
          contact_number: newContactNumber.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save contact');
      }
      const created = json.data;
      setSelectedItem({
        ...selectedItem,
        saved_contacts: [created, ...(selectedItem.saved_contacts || [])],
      });
      setNewContactName('');
      setNewContactNumber('');
      showToast('Contact Saved', `Added ${created.name} to saved forwarding contacts.`);
    } catch (err: any) {
      showToast('Error', err.message, 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/70 dark:border-blue-900/40 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-600 text-white flex items-center justify-center font-bold">
            <PhoneCall className="w-5 h-5" />
          </div>
          <div>
            <p className="font-black text-slate-900 dark:text-white text-sm">
              PBX DIDs, Call Forwarding &amp; CDR Call Logs
            </p>
            <p className="text-xs text-blue-700 dark:text-blue-300 font-medium mt-0.5">
              View attached DID numbers, FreePBX cluster servers, live Call Forwarding state, and CDR logs
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/admin/call-forwarding?property_id=${selectedPropForDrawer.id}`}
            className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-2xs transition"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Manage Call Forwarding</span>
          </a>
          <a
            href={`/admin/call-logs?property_id=${selectedPropForDrawer.id}`}
            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white font-bold text-xs flex items-center gap-1.5 shadow-2xs transition"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>View CDR Logs</span>
          </a>
        </div>
      </div>

      {!propertyDrawerData?.services || propertyDrawerData.services.length === 0 ? (
        <div className="p-10 text-center border border-dashed border-slate-200 dark:border-[#222430] rounded-2xl space-y-2 text-slate-400">
          <PhoneCall className="w-8 h-8 mx-auto opacity-40" />
          <p className="font-bold text-slate-700 dark:text-slate-300 text-sm">
            No DIDs / Voice Services Attached Yet
          </p>
          <p className="text-xs text-slate-400 max-w-sm mx-auto">
            Assign a DID or Voice service in Tab 2 (Services) to control Call Forwarding and view live CDR logs for this property.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {propertyDrawerData.services.map((svc: any) => (
            <div
              key={svc.id}
              className="p-3.5 rounded-xl bg-white dark:bg-[#181a24] border border-slate-200 dark:border-[#222430] flex flex-wrap items-center justify-between gap-3"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-slate-900 dark:text-white text-sm">
                    {svc.did_number || svc.normalized_did || svc.service_name}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    PBX Server #{svc.pbx_server_id || 1} (
                    {svc.pbx_server_id === 2
                      ? '162.248.187.142'
                      : svc.pbx_server_id === 3
                      ? '162.248.187.240'
                      : '162.248.187.115'}
                    )
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  {svc.service_name} • {svc.carrier || 'AAA SIP Trunk'}
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    svc.call_forwarding_state === 'ON'
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  {svc.call_forwarding_state === 'ON'
                    ? `FWD ON → ${svc.call_forwarding_destination || 'Active'}`
                    : 'FWD OFF (PBX Normal)'}
                </span>
                <button
                  type="button"
                  onClick={() => handleOpenConfigureModal(svc)}
                  disabled={loadingServiceId === svc.id}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#252836] hover:bg-slate-50 dark:hover:bg-[#222430] text-xs font-bold text-blue-600 dark:text-blue-400 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  {loadingServiceId === svc.id && (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  )}
                  <span>Configure</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Per-Property Blacklist Callers */}
      <BlacklistManagerPanel
        apiBasePath="/api/admin/blacklist"
        properties={[{ id: selectedPropForDrawer.id, name: selectedPropForDrawer.name }]}
        dids={(propertyDrawerData?.services || []).map((svc: any) => ({
          id: svc.id,
          property_id: selectedPropForDrawer.id,
          phone_number: svc.did_number || svc.phone_number || svc.normalized_did || svc.service_name,
          normalized_did: svc.normalized_did,
        }))}
        lockedPropertyId={selectedPropForDrawer.id}
      />

      {typeof document !== 'undefined' &&
        createPortal(
          <>
            {toast && (
              <div
                className={`fixed bottom-5 right-5 z-[70] px-4 py-3 rounded-xl shadow-lg border flex items-center gap-3 text-xs font-medium ${
                  toast.type === 'error'
                    ? 'bg-rose-950 text-rose-100 border-rose-800'
                    : 'bg-emerald-950 text-emerald-100 border-emerald-800'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <div>
                  <p className="font-bold">{toast.title}</p>
                  <p className="opacity-90">{toast.message}</p>
                </div>
              </div>
            )}

            <ConfigureForwardingModal
              selectedItem={selectedItem}
              setSelectedItem={setSelectedItem}
              modalServerId={modalServerId}
              setModalServerId={setModalServerId}
              modalUsername={modalUsername}
              setModalUsername={setModalUsername}
              modalTargets={modalTargets}
              setModalTargets={setModalTargets}
              newContactName={newContactName}
              setNewContactName={setNewContactName}
              newContactNumber={newContactNumber}
              setNewContactNumber={setNewContactNumber}
              submitting={submitting}
              refreshingLive={refreshingLive}
              handleRefreshLiveStatus={handleRefreshLiveStatus}
              handleToggleSavedContactIntoTargets={handleToggleSavedContactIntoTargets}
              handleSaveNewContact={handleSaveNewContact}
              handleDisableForwarding={handleDisableForwarding}
              handleEnableForwarding={handleEnableForwarding}
            />
          </>,
          document.body
        )}
    </div>
  );
}

