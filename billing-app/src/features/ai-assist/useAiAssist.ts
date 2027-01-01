import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { askAssistant, cancelAssistChange, confirmAssistChange, editAssistMenu, editAssistPurchase, getAssistConfig, getAssistHistory, uploadAssistDocument, type AssistTurn, type DocumentKind, type MenuRow, type Receipt } from './api';

const previousActivity = 'previous-activity';

export function useAiAssist(actorId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const key = ['billiq-ai-assist', actorId] as const;
  const config = useQuery({ queryKey: [...key, 'config'], queryFn: getAssistConfig, enabled: enabled && !!actorId, retry: false, gcTime: 0 });
  const historyKey = [...key, 'history'] as const;
  const history = useQuery({ queryKey: historyKey, queryFn: getAssistHistory, enabled: enabled && config.isSuccess, retry: false, gcTime: 0 });
  const [selected, setSelected] = useState<string | null>();
  const navigation = useRef(0);
  const conversations = new Map<string, { id: string; title: string; updatedAt: string }>();
  for (const turn of history.data ?? []) {
    const id = turn.conversation_id ?? previousActivity;
    const existing = conversations.get(id);
    if (!existing) conversations.set(id, { id, title: id === previousActivity ? 'Previous activity' : turn.question || turn.message, updatedAt: turn.created_at });
    else if (id !== previousActivity && turn.question) existing.title = turn.question;
  }
  const conversationList = Array.from(conversations.values());
  const activeConversationId = selected === undefined ? conversationList[0]?.id ?? null : selected;
  const turns = activeConversationId
    ? (history.data ?? []).filter((turn) => (turn.conversation_id ?? previousActivity) === activeConversationId)
    : [];
  const serverConversationId = activeConversationId === previousActivity ? undefined : activeConversationId ?? undefined;

  function selectConversation(id: string | null) {
    navigation.current++;
    setSelected(id);
  }

  function storeTurn(turn: AssistTurn) {
    queryClient.setQueryData<AssistTurn[]>(historyKey, (previous = []) =>
      [turn, ...previous.filter((item) => item.id !== turn.id)]
        .sort((first, second) => second.created_at.localeCompare(first.created_at)).slice(0, 30));
  }

  function openReceivedConversation(turn: AssistTurn, startedAt: number) {
    storeTurn(turn);
    if (navigation.current === startedAt) setSelected(turn.conversation_id ?? previousActivity);
  }

  const send = useMutation({
    mutationFn: (message: string) => askAssistant(message, serverConversationId),
    onMutate: () => navigation.current,
    onSuccess: (turn, message, startedAt) => openReceivedConversation({ ...turn, question: turn.question ?? message }, startedAt),
  });
  const upload = useMutation({
    mutationFn: ({ kind, form }: { kind: DocumentKind; form: FormData }) => uploadAssistDocument({ kind, form, conversationId: serverConversationId }),
    onMutate: () => navigation.current,
    onSuccess: (turn, _input, startedAt) => openReceivedConversation(turn, startedAt),
  });
  const editMenu = useMutation({ mutationFn: ({ id, revision, row }: { id: string; revision: string; row: Pick<MenuRow, 'row' | 'values' | 'include'> }) =>
    editAssistMenu(id, revision, row), onSuccess: storeTurn });
  const editPurchase = useMutation({ mutationFn: ({ id, revision, receipt }: { id: string; revision: string; receipt: Receipt }) =>
    editAssistPurchase(id, revision, receipt), onSuccess: storeTurn });
  const review = useMutation({
    mutationFn: ({ id, confirm, revision }: { id: string; confirm: boolean; revision?: string }) => {
      if (!confirm) return cancelAssistChange(id);
      return revision ? confirmAssistChange(id, revision) : confirmAssistChange(id);
    },
    onSuccess: (turn) => {
      storeTurn(turn);
      if (turn.status === 'applied') {
        void queryClient.invalidateQueries({ queryKey: ['products'] });
        void queryClient.invalidateQueries({ queryKey: ['settings'] });
        void queryClient.invalidateQueries({ queryKey: ['business-preferences'] });
        if (turn.purchase_result) {
          void queryClient.invalidateQueries({ queryKey: ['inventory'] });
          void queryClient.invalidateQueries({ queryKey: ['purchases'] });
        }
      }
    },
  });
  return {
    config, history, send, review, upload, editMenu, editPurchase, turns, activeConversationId,
    conversations: conversationList, openConversation: (id: string) => selectConversation(id), newConversation: () => selectConversation(null),
  };
}
