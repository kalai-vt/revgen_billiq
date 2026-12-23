import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { KITCHEN_WORKFLOW_DESCRIPTION, KITCHEN_WORKFLOW_LABEL } from '@/features/restaurant/lib/kitchenWorkflow';
import { getBusinessPreferences, updateSettings } from '@/features/settings/api';
import { apiErrorMessage } from '@/lib/query-error';

export function KitchenWorkflowSetting() {
  const client = useQueryClient();
  const preferences = useQuery({ queryKey: ['business-preferences'], queryFn: getBusinessPreferences });
  const save = useMutation({
    mutationFn: (enabled: boolean) => updateSettings({ simplified_kitchen_workflow: enabled }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['business-preferences'] });
      toast.success('Kitchen workflow updated');
    },
    onError: (error) => toast.error(apiErrorMessage(error, 'Could not update the kitchen workflow')),
  });

  return (
    <div className="flex items-start gap-3">
      <input
        id="simplified-kitchen-workflow"
        type="checkbox"
        role="switch"
        className="mt-1 size-4 rounded border-input accent-primary"
        aria-describedby="kitchen-workflow-description"
        checked={preferences.data?.simplified_kitchen_workflow ?? false}
        disabled={!preferences.data || save.isPending}
        onChange={(event) => save.mutate(event.target.checked)}
      />
      <div className="space-y-1">
        <Label htmlFor="simplified-kitchen-workflow">{KITCHEN_WORKFLOW_LABEL}</Label>
        <p id="kitchen-workflow-description" className="text-sm text-muted-foreground">{KITCHEN_WORKFLOW_DESCRIPTION}</p>
        {preferences.isError && !preferences.data && (
          <button type="button" className="text-sm text-primary underline" onClick={() => void preferences.refetch()}>
            Reload kitchen settings
          </button>
        )}
      </div>
    </div>
  );
}
