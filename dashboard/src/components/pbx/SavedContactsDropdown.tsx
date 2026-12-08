'use client';

import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, Check, UserCheck } from 'lucide-react';

export interface DropdownSavedContact {
  id: string;
  name: string;
  phone_number: string;
}

export interface DropdownForwardingTarget {
  name: string;
  number: string;
}

interface SavedContactsDropdownProps {
  contacts: DropdownSavedContact[];
  selectedTargets: DropdownForwardingTarget[];
  onToggle: (contact: any) => void;
}

export function SavedContactsDropdown({
  contacts,
  selectedTargets,
  onToggle,
}: SavedContactsDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const selectedContacts = contacts.filter((c) =>
    selectedTargets.some(
      (t) => t.number.replace(/[^0-9]/g, '') === c.phone_number.replace(/[^0-9]/g, '')
    )
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-[#191b24] border border-slate-200 dark:border-[#282b3a] hover:border-blue-400 flex items-center justify-between gap-2 text-xs cursor-pointer transition"
      >
        <div className="flex items-center gap-2 min-w-0">
          <UserCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          {selectedContacts.length > 0 ? (
            <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
              {selectedContacts.length} selected:{' '}
              <span className="text-blue-600 dark:text-blue-400 font-mono">
                {selectedContacts.map((c) => `${c.name} (${c.phone_number})`).join(', ')}
              </span>
            </span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">
              Select Saved Forwarding Contacts ({contacts.length} available)
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute z-30 left-0 right-0 mt-1.5 rounded-xl bg-white dark:bg-[#191b26] border border-slate-200 dark:border-[#2a2d3d] shadow-xl max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-[#242736]">
          {contacts.map((c) => {
            const isSelected = selectedTargets.some(
              (t) => t.number.replace(/[^0-9]/g, '') === c.phone_number.replace(/[^0-9]/g, '')
            );
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onToggle(c)}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition cursor-pointer ${
                  isSelected
                    ? 'bg-blue-50/70 dark:bg-blue-950/30'
                    : 'hover:bg-slate-50 dark:hover:bg-[#202331]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {c.name}:
                  </span>
                  <span className="font-mono font-bold text-blue-600 dark:text-blue-400 shrink-0">
                    {c.phone_number}
                  </span>
                </div>
                <span
                  className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition ${
                    isSelected
                      ? 'bg-blue-600 border-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-[#12141c]'
                  }`}
                >
                  {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
