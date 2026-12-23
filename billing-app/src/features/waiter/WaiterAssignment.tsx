import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { listTeamMembers } from '@/features/auth/api';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { apiErrorMessage } from '@/lib/query-error';
import { assign } from './api';

export function WaiterAssignment({ orderId, waiterId }: { orderId: string; waiterId?: string | null }) {
  const { user } = useAuth();
  const featureFlags = useFeatureFlags().data;
  const enabled = !!(featureFlags?.waiter_web || featureFlags?.waiter_android) && (user?.role === 'owner' || user?.role === 'manager');
  const client = useQueryClient();
  const members = useQuery({ queryKey: ['team-members'], queryFn: listTeamMembers, enabled });
  const save = useMutation({
    mutationFn: (id: string) => assign(orderId, id === 'unassigned' ? null : id),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['restaurant'] }),
  });
  if (!enabled) return null;
  const waiters = (members.data?.items ?? []).filter((member) => member.role === 'waiter' && (member.status === 'active' || member.id === waiterId));
  const name = (id: string) => {
    const member = waiters.find((person) => person.id === id);
    return member ? `${member.first_name} ${member.last_name}` : 'Unassigned';
  };
  return <div className="space-y-1">
    <Select value={waiterId ?? 'unassigned'} disabled={members.isPending || save.isPending} onValueChange={(id) => { if (id && id !== (waiterId ?? 'unassigned')) save.mutate(id); }}>
      <SelectTrigger aria-label="Assigned waiter"><SelectValue>{(id: string) => `Waiter · ${name(id)}`}</SelectValue></SelectTrigger>
      <SelectContent>
        <SelectItem value="unassigned">Unassigned</SelectItem>
        {waiters.map((member) => <SelectItem key={member.id} value={member.id} disabled={member.status !== 'active'}>{name(member.id)}</SelectItem>)}
      </SelectContent>
    </Select>
    {(save.isError || members.isError) && <p role="alert" className="text-xs text-destructive">{apiErrorMessage(save.error ?? members.error, 'Could not load or save the waiter assignment.')}</p>}
  </div>;
}
