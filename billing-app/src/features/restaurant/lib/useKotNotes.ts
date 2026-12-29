import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteQuickInstruction, getKotNotesConfiguration, saveQuickInstruction,
  type ItemNotesInput, type OrderItem, type QuickInstruction,
} from '../api';
import { RESTAURANT_SYNC_INTERVAL_MS } from './sync';

const CONFIG_KEY = ['restaurant', 'kot-quick-instructions'] as const;

export function useKotNotesConfiguration(enabled = true) {
  return useQuery({
    queryKey: CONFIG_KEY,
    queryFn: getKotNotesConfiguration,
    enabled,
    refetchInterval: RESTAURANT_SYNC_INTERVAL_MS,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
}

export function useEditKotNotesConfiguration() {
  const query = useKotNotesConfiguration();
  const cache = useQueryClient();
  const [draft, setDraft] = useState<(Omit<QuickInstruction, 'id'> & { id?: string }) | null>(null);
  const save = useMutation({
    mutationFn: () => {
      if (!draft) throw new Error('Select a quick instruction.');
      const { id, label, enabled } = draft;
      return saveQuickInstruction({ label: label.trim(), enabled }, id);
    },
    onSuccess: (data) => {
      cache.setQueryData(CONFIG_KEY, data);
      setDraft(null);
    },
  });
  const remove = useMutation({
    mutationFn: deleteQuickInstruction,
    onSuccess: (data) => cache.setQueryData(CONFIG_KEY, data),
  });
  return {
    query, draft, setDraft, save, remove,
    edit: (item?: QuickInstruction) => {
      save.reset();
      remove.reset();
      setDraft(item ?? { label: '', enabled: true });
    },
  };
}

export function useKotNoteDraft(item?: OrderItem | null) {
  const config = useKotNotesConfiguration(!!item);
  const initial = item?.modifier_snapshot?.quick_instructions ?? [];
  const [selected, setSelected] = useState<string[] | null>(null);
  const [note, setNote] = useState(item?.notes ?? '');
  const ids = selected ?? initial.map((entry) => entry.id);
  const choices = (config.data?.items ?? []).filter((entry) => entry.enabled);
  const retained = initial.filter((entry) => ids.includes(entry.id) && !choices.some((choice) => choice.id === entry.id));
  const enabled = !!item && config.data?.enabled === true;
  const payload: ItemNotesInput = {
    notes: note.trim() || null,
    ...(enabled && selected !== null ? { quick_instruction_ids: selected } : {}),
  };

  return {
    enabled, note, setNote, ids, choices, retained, payload,
    toggle: (id: string) => setSelected((previous) => {
      const next = previous ?? ids;
      if (next.includes(id)) return next.filter((key) => key !== id);
      return next.length < 20 ? [...next, id] : next;
    }),
  };
}

export function kitchenNoteLines(item: OrderItem): string[] {
  const labels = (item.modifier_snapshot?.quick_instructions ?? []).map((entry) => entry.label);
  return item.notes ? [...labels, item.notes] : labels;
}
