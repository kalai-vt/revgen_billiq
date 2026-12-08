import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import * as customersApi from '@/features/customers/api';
import type { Customer } from '@/features/customers/api';
import { Sheet } from '~/components/Sheet';
import { AppText, Avatar, Badge, EmptyState, Field } from '~/components/ui';
import { errorMessage, money } from '~/lib/format';
import { colors, radius, space } from '~/theme';

/** Find an existing customer for the bill (the web Billing screen's CustomerPicker). */
export function CustomerSearchModal({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (customer: Customer) => void }) {
  const [query, setQuery] = useState('');
  const term = query.trim();
  const results = useQuery({
    queryKey: ['customers', 'search', term],
    queryFn: () => customersApi.listCustomers({ q: term || undefined, page: 1, page_size: 20, is_active: true }),
    enabled: visible,
  });

  return (
    <Sheet visible={visible} title="Find customer" onClose={onClose}>
      <Field icon="search" value={query} onChangeText={setQuery} placeholder="Name or mobile number" autoFocus autoCorrect={false} />
      {results.isPending ? (
        <ActivityIndicator color={colors.primary} />
      ) : results.error ? (
        <AppText variant="caption" color={colors.destructive}>
          {errorMessage(results.error)}
        </AppText>
      ) : (results.data?.items.length ?? 0) === 0 ? (
        <EmptyState icon="users" title="No matching customers" message="Type the name and phone on the bill instead — it's kept on the invoice." />
      ) : (
        results.data!.items.map((c) => (
          <Pressable key={c.id} onPress={() => onPick(c)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.accent, borderColor: colors.primary }]}>
            <Avatar name={c.name} size={40} />
            <View style={{ flex: 1 }}>
              <AppText variant="subheading">{c.name}</AppText>
              <AppText variant="caption">
                {c.mobile ?? 'No mobile'}
                {c.outstanding_amount > 0 ? ` · owes ${money(c.outstanding_amount)}` : ''}
              </AppText>
            </View>
            {c.is_credit_enabled ? <Badge label="Credit" icon="credit-card" background={colors.infoSoft} foreground="#1D4ED8" /> : null}
          </Pressable>
        ))
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border },
});
