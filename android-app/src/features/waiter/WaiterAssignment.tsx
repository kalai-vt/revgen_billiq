import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { listTeamMembers } from '@/features/auth/api';
import { assign, getManagement } from '@/features/waiter/api';
import { AppText, Button, Card } from '~/components/ui';
import { toast } from '~/components/toast';
import { useAuthStore, isManagerOrOwner } from '~/lib/session';
import { errorMessage } from '~/lib/format';
import { space } from '~/theme';

export function WaiterAssignment({ orderId, waiterId }: { orderId: string; waiterId?: string | null }) {
  const user = useAuthStore((s) => s.user);
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const config = useQuery({queryKey:['waiter-management',user?.id],queryFn:getManagement,enabled:isManagerOrOwner(user?.role)});
  const enabled = !!config.data && (config.data.platforms.android || config.data.platforms.web);
  const members = useQuery({queryKey:['team-members',user?.id],queryFn:listTeamMembers,enabled:enabled && open});
  const save = useMutation({
    mutationFn:(id: string | null) => assign(orderId,id),
    onSuccess:() => {setOpen(false); void client.invalidateQueries({queryKey:['restaurant']}); toast.success('Waiter assignment saved');},
    onError:(error) => toast.error(errorMessage(error,'Could not assign a waiter')),
  });
  if (!enabled) return null;
  const current = members.data?.items.find((member) => member.id === waiterId);
  return <>
    <Button title={current ? current.first_name : 'Assign waiter'} variant="outline" size="sm" onPress={() => setOpen(true)} />
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={{flex:1,justifyContent:'center',padding:space.md,backgroundColor:'#221c4355'}}>
        <Card accessibilityViewIsModal style={{maxHeight:'75%',gap:space.sm}}>
          <AppText variant="subheading">Assign waiter</AppText>
          {members.isPending && <AppText>Loading team…</AppText>}
          {members.isError && <AppText accessibilityRole="alert">{errorMessage(members.error,'Could not load waiters')}</AppText>}
          <ScrollView contentContainerStyle={{gap:space.sm}}>
            {members.data?.items.filter((member) => member.role === 'waiter' && member.status === 'active').map((member) => (
              <Button key={member.id} title={`${member.first_name} ${member.last_name}`} disabled={save.isPending || member.id === waiterId}
                variant="outline" onPress={() => save.mutate(member.id)} />
            ))}
          </ScrollView>
          {waiterId && <Button title="Remove assignment" variant="outline" disabled={save.isPending} onPress={() => save.mutate(null)} />}
          <Button title="Close" variant="ghost" onPress={() => setOpen(false)} />
        </Card>
      </View>
    </Modal>
  </>;
}
