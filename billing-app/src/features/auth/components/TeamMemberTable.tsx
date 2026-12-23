import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { apiErrorMessage } from '@/lib/query-error';
import { setMemberAccess } from '@/features/waiter/api';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import * as authApi from '@/features/auth/api';

export function TeamMemberTable({ waiterAccess = false }: { waiterAccess?: boolean }) {
  const client = useQueryClient();
  const change = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof setMemberAccess>[1] }) => setMemberAccess(id, body),
    onSuccess: () => void client.invalidateQueries({ queryKey: ['team-members'] }),
  });
  const { data, isLoading } = useQuery({
    queryKey: ['team-members'],
    queryFn: authApi.listTeamMembers,
  });

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading team…</p>;

  return (<div>
    {change.isError && <p role="alert" className="text-sm text-destructive">{apiErrorMessage(change.error, "Could not update access.")}</p>}
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead className="hidden sm:table-cell">Email</TableHead>
          <TableHead>Role</TableHead>
          <TableHead className="hidden sm:table-cell">Status</TableHead>
          {waiterAccess && <TableHead>Waiter access</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {data?.items.map((member) => (
          <TableRow key={member.id}>
            <TableCell className="font-medium">
              {member.first_name} {member.last_name}
            </TableCell>
            <TableCell className="hidden sm:table-cell">{member.email}</TableCell>
            <TableCell className="capitalize">
              <Badge variant="secondary">{member.role}</Badge>
            </TableCell>
            <TableCell className="hidden capitalize sm:table-cell">{member.status}</TableCell>
            {waiterAccess && <TableCell>
              {member.role === 'waiter' && <Button size="sm" variant="outline" disabled={change.isPending}
                onClick={() => change.mutate({ id: member.id, body: { active: member.status !== 'active' } })}>
                {member.status === 'active' ? 'Deactivate' : 'Reactivate'}
              </Button>}
              {member.role === 'manager' && <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="accent-primary" checked={!!member.can_view_waiter_reports} disabled={change.isPending}
                  onChange={(event) => change.mutate({ id: member.id, body: { can_view_waiter_reports: event.target.checked } })} />
                View team reports
              </label>}
            </TableCell>}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  </div>);
}
