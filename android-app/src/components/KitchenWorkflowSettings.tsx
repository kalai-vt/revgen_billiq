import { Switch } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KITCHEN_WORKFLOW_DESCRIPTION, KITCHEN_WORKFLOW_LABEL } from '@/features/restaurant/lib/kitchenWorkflow';
import { getBusinessPreferences, updateSettings } from '@/features/settings/api';
import { AppText, Button, Card, CardHeader } from '~/components/ui';
import { toast } from '~/components/toast';
import { errorMessage } from '~/lib/format';
import { useAuthStore } from '~/lib/session';
import { colors, space } from '~/theme';

export function KitchenWorkflowSettings() {
  const client = useQueryClient();
  const owner = useAuthStore((s) => s.user?.role === 'owner');
  const preferences = useQuery({ queryKey: ['settings', 'business-preferences'], queryFn: getBusinessPreferences });
  const save = useMutation({
    mutationFn: (enabled: boolean) => updateSettings({ simplified_kitchen_workflow: enabled }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['settings', 'business-preferences'] });
      toast.success('Kitchen workflow updated');
    },
    onError: (error) => toast.error(errorMessage(error, 'Could not update the kitchen workflow')),
  });

  return (
    <Card style={{ gap: space.sm }}>
      <CardHeader
        icon="check-circle"
        title={KITCHEN_WORKFLOW_LABEL}
        subtitle={KITCHEN_WORKFLOW_DESCRIPTION}
        right={<Switch
          accessibilityLabel={KITCHEN_WORKFLOW_LABEL}
          value={preferences.data?.simplified_kitchen_workflow ?? false}
          disabled={!owner || !preferences.data || save.isPending}
          onValueChange={(enabled) => save.mutate(enabled)}
          trackColor={{ false: colors.border, true: colors.primary }}
          thumbColor="#FFFFFF"
        />}
      />
      {!owner && <AppText variant="caption">Your cafe owner can change this setting.</AppText>}
      {preferences.isError && !preferences.data && (
        <Button title="Reload kitchen settings" variant="outline" size="sm" onPress={() => void preferences.refetch()} />
      )}
    </Card>
  );
}
