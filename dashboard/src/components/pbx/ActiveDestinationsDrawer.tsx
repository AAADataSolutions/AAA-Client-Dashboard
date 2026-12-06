'use client';

import React, { useState, useEffect } from 'react';
import { X, Plus, Trash2, Edit2, Check, Loader2, PhoneForwarded } from 'lucide-react';

export interface ActiveDestinationTarget {
  name: string;
  number: string;
}

interface ActiveDestinationsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  phoneNumber: string;
  propertyName: string;
  initialTargets: ActiveDestinationTarget[];
  onSaveTargets: (targets: ActiveDestinationTarget[]) => Promise<void>;
  saving: boolean;
}

export function ActiveDestinationsDrawer({
  isOpen,
  onClose,
  phoneNumber,
  propertyName,
  initialTargets,
  onSaveTargets,
  saving,
}: ActiveDestinationsDrawerProps) {
  const [targets, setTargets] = useState<ActiveDestinationTarget[]>([]);
  const [newName, setNewName] = useState('');
  const [newNumber, setNewNumber] = useState('');
  const [editingIdx, setEditingIdx] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editNumber, setEditNumber] = useState('');

  useEffect(() => {
    if (isOpen) {
      setTargets(initialTargets.map((t) => ({ name: t.name || 'Contact', number: t.number || '' })));
      setNewName('');
      setNewNumber('');
      setEditingIdx(null);
    }
  }, [isOpen, initialTargets]);

  if (!isOpen) return null;

  const handleAdd = () => {
    if (!newNumber.trim()) return;
    setTargets((prev) => [
      ...prev,
      { name: newName.trim() || 'Forwarding Contact', number: newNumber.trim() },
    ]);
    setNewName('');
    setNewNumber('');
  };

  const handleStartEdit = (idx: number) => {
    setEditingIdx(idx);
    setEditName(targets[idx].name);
    setEditNumber(targets[idx].number);
  };

  const handleSaveEdit = (idx: number) => {
    if (!editNumber.trim()) return;
    setTargets((prev) =>
      prev.map((t, i) =>
        i === idx ? { name: editName.trim() || 'Forwarding Contact', number: editNumber.trim() } : t
      )
    );
    setEditingIdx(null);
  };

  const handleDelete = (idx: number) => {
    setTargets((prev) => prev.filter((_, i) => i !== idx));
    if (editingIdx === idx) setEditingIdx(null);
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#13151c] border-l border-slate-200 dark:border-[#222430] h-full flex flex-col shadow-2xl">
        {/* Header */}
        <div className="p-5 border-b border-slate-100 dark:border-[#222430] flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <PhoneForwarded className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active Forwarding Numbers
              </h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">{phoneNumber}</span> • {propertyName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1e202b] text-slate-400 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Add New Number */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#191b24] border border-slate-200/80 dark:border-[#262936] space-y-2.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
              Add Destination Number
            </span>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Label (e.g. Owner)"
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111217] border border-slate-200 dark:border-[#222430] text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={newNumber}
                onChange={(e) => setNewNumber(e.target.value)}
                placeholder="Phone Number"
                className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#111217] border border-slate-200 dark:border-[#222430] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!newNumber.trim()}
              className="w-full py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Number to List
            </button>
          </div>

          {/* Numbers List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Destinations ({targets.length})
              </span>
              {targets.length === 0 && (
                <span className="text-[11px] text-rose-500 font-semibold">
                  Saving with 0 numbers will turn forwarding OFF
                </span>
              )}
            </div>

            {targets.length === 0 ? (
              <div className="p-6 text-center rounded-xl border border-dashed border-slate-200 dark:border-[#222430] text-xs text-slate-400">
                No destination numbers in list. Add one above or save to turn forwarding OFF.
              </div>
            ) : (
              <div className="space-y-2">
                {targets.map((t, idx) => (
                  <div
                    key={idx}
                    className="p-3 rounded-xl bg-white dark:bg-[#181a24] border border-slate-200 dark:border-[#222430] flex items-center justify-between gap-2"
                  >
                    {editingIdx === idx ? (
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          placeholder="Label"
                          className="w-1/2 px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#111217] border border-slate-200 dark:border-[#222430] text-xs"
                        />
                        <input
                          type="text"
                          value={editNumber}
                          onChange={(e) => setEditNumber(e.target.value)}
                          placeholder="Number"
                          className="w-1/2 px-2 py-1 rounded-lg bg-slate-50 dark:bg-[#111217] border border-slate-200 dark:border-[#222430] text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(idx)}
                          className="p-1.5 rounded-lg bg-emerald-600 text-white cursor-pointer"
                          title="Confirm"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{t.name}</p>
                          <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                            {t.number}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleStartEdit(idx)}
                            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-[#222430] text-slate-500 cursor-pointer"
                            title="Edit"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(idx)}
                            className="p-1.5 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-500 cursor-pointer"
                            title="Remove"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-100 dark:border-[#222430] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#222430] text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onSaveTargets(targets)}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer transition disabled:opacity-50"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{targets.length === 0 ? 'Save (Turn OFF)' : 'Save & Sync to PBX'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
