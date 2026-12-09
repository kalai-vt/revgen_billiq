import { useState } from 'react';
import { Switch, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as settingsApi from '@/features/settings/api';
import { toast } from '~/components/toast';
import { AppText, Button, Card, CardHeader, Field } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { hasRole, useAuthStore } from '~/lib/session';
import { colors, space } from '~/theme';

/** The server's own cap (SettingsUpdate.parcel_charge_amount). */
const MAX_PARCEL_CHARGE = 10000;

/** Parses what was typed into the amount box; NaN for anything that isn't a plain number. */
export function parseAmount(text: string): number {
  const cleaned = text.trim().replace(',', '.');
  return /^\d*\.?\d+$/.test(cleaned) || /^\d+\.$/.test(cleaned) ? Number(cleaned) : NaN;
}

/** More > Other settings > Parcel charges. Shop-wide, saved on the server: the owner turns it on
 * and sets the charge per parcel; every till then starts a bill at one parcel and staff change
 * the count with − / + at checkout. Others see the current setting read-only. */
export function ParcelChargeSettings() {
  const queryClient = useQueryClient();
  const role = useAuthStore((s) => s.user?.role);
  const canEdit = hasRole(role, 'owner');
  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: settingsApi.getBusinessPreferences });

  const saved = {
    enabled: preferences.data?.parcel_charge_enabled ?? false,
    amount: preferences.data?.parcel_charge_amount ?? 0,
  };
  // null until the owner touches something — until then the screen simply shows what's saved,
  // and picks up a change made on another device on the next refetch.
  const [draft, setDraft] = useState<{ enabled: boolean; amountText: string } | null>(null);
  const enabled = draft?.enabled ?? saved.enabled;
  const amountText = draft?.amountText ?? (saved.amount > 0 ? String(saved.amount) : '');
  const amount = parseAmount(amountText);

  let amountError: string | null = null;
  if (enabled && amountText.trim() === '') amountError = 'Enter the charge per parcel.';
  else if (amountText.trim() !== '' && !(amount > 0)) amountError = 'Enter an amount above zero, like 10 or 12.50.';
  else if (amount > MAX_PARCEL_CHARGE) amountError = `At most ${money(MAX_PARCEL_CHARGE)} per parcel.`;

  const changed = draft !== null && (enabled !== saved.enabled || (amount > 0 && amount !== saved.amount));

  const save = useMutation({
    mutationFn: () =>
      settingsApi.updateSettings({
        parcel_charge_enabled: enabled,
        // Turning it off keeps the amount, so switching back on later doesn't mean typing it again.
        ...(amount > 0 ? { parcel_charge_amount: amount } : {}),
      }),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: ['settings'] });
      setDraft(null);
      toast.success(
        result.parcel_charge_enabled
          ? `Parcel charges on · ${money(result.parcel_charge_amount)} per parcel`
          : 'Parcel charges off',
      );
    },
    onError: (err) => toast.error(errorMessage(err, 'Could not save the parcel charge')),
  });

  return (
    <Card style={{ gap: space.md }}>
      <CardHeader
        icon="package"
        tint={colors.warning}
        title="Parcel charges"
        subtitle={
          enabled
            ? 'Added after tax on every bill. Billing starts at 1 parcel — change it with − / +, or 0 for dine-in.'
            : 'Turn on to add a charge per parcel to takeaway bills.'
        }
        right={
          <Switch
            accessibilityLabel="Parcel charges"
            value={enabled}
            disabled={!canEdit || preferences.isLoading}
            onValueChange={(next) => setDraft({ enabled: next, amountText })}
            trackColor={{ true: colors.primary, false: colors.border }}
            thumbColor="#FFFFFF"
          />
        }
      />
      {enabled ? (
        <Field
          label="Charge per parcel (₹)"
          icon="tag"
          value={amountText}
          onChangeText={(text) => setDraft({ enabled, amountText: text })}
          editable={canEdit}
          keyboardType="decimal-pad"
          placeholder="e.g. 10"
          error={canEdit ? amountError : null}
        />
      ) : null}
      {canEdit ? (
        changed || save.isPending ? (
          <Button title="Save" icon="check" loading={save.isPending} disabled={!!amountError} onPress={() => save.mutate()} />
        ) : null
      ) : (
        <View>
          <AppText variant="caption">Only the shop owner can change this.</AppText>
        </View>
      )}
    </Card>
  );
}
