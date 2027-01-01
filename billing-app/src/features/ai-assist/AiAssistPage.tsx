import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, History, Mic, Paperclip, Send, Sparkles, Square, SquarePen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { downloadBlob } from '@/lib/download-blob';
import { cn } from '@/lib/utils';
import { ASSIST_DOCUMENTS, assistExamples, assistStartupIssue, downloadAssistResult, getAssistSpeech, transcribeAssistAudio, type AssistTurn, type DocumentKind, type ExportFormat } from './api';
import { AiAssistResponse } from './AiAssistResponse';
import { MenuImportReview } from './MenuImportReview';
import { PurchaseReview } from './PurchaseReview';
import { useAiAssist } from './useAiAssist';

export function AiAssistPage({ embedded = false, pathname, onNavigate }: { embedded?: boolean; pathname?: string; onNavigate?: () => void }) {
  const { user, tenant } = useAuth();
  const {
    config, history, send, review, upload, editMenu, editPurchase,
    turns, conversations, activeConversationId, openConversation, newConversation,
  } = useAiAssist(user?.id, true);
  const [draft, setDraft] = useState('');
  const [pendingQuestion, setPendingQuestion] = useState<{ text: string; time: string } | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [voiceState, setVoiceState] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [voiceError, setVoiceError] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const playback = useRef<{ id: string; audio?: HTMLAudioElement } | null>(null);
  const recording = useRef<{ recorder: MediaRecorder; discard: boolean; timeout?: number } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  const conversationContent = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const documentKind = useRef<DocumentKind>('menu');
  const active = useRef(true);
  const latestTurn = turns[0]?.id;
  const busyReply = send.isPending || upload.isPending;
  useLayoutEffect(() => {
    const area = scrollArea.current;
    if (!showHistory && area) {
      followLatest.current = true;
      area.scrollTop = area.scrollHeight;
    }
  }, [activeConversationId, busyReply, latestTurn, showHistory]);
  useEffect(() => {
    const content = conversationContent.current;
    const area = scrollArea.current;
    if (!content || !area || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(() => {
      if (followLatest.current) area.scrollTop = area.scrollHeight;
    });
    resize.observe(content);
    return () => resize.disconnect();
  }, [showHistory]);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      playback.current?.audio?.pause();
      playback.current = null;
      const current = recording.current;
      if (current) {
        current.discard = true;
        if (current.recorder.state === 'recording') current.recorder.stop();
        current.recorder.stream.getTracks().forEach((track) => track.stop());
        window.clearTimeout(current.timeout);
      }
    };
  }, []);

  async function toggleVoice() {
    if (recording.current?.recorder.state === 'recording') {
      recording.current.recorder.stop();
      return;
    }
    setVoiceError('');
    playback.current?.audio?.pause();
    playback.current = null;
    setPlaying(null);
    setVoiceState('starting');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!active.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const recorder = new MediaRecorder(stream);
      const parts: Blob[] = [];
      const current = { recorder, discard: false, timeout: undefined as number | undefined };
      recording.current = current;
      recorder.ondataavailable = ({ data }) => { if (data.size) parts.push(data); };
      recorder.onstop = async () => {
        recorder.stream.getTracks().forEach((track) => track.stop());
        window.clearTimeout(current.timeout);
        if (recording.current === current) recording.current = null;
        if (current.discard || !active.current) return;
        setVoiceState('transcribing');
        try {
          const form = new FormData();
          form.append('file', new Blob(parts, { type: recorder.mimeType }), 'request-audio');
          const { text } = await transcribeAssistAudio(form);
          if (active.current) { setDraft(text); input.current?.focus(); }
        } catch (error) {
          if (active.current) setVoiceError(error instanceof Error ? error.message : 'Could not transcribe the recording.');
        } finally {
          if (active.current) setVoiceState('idle');
        }
      };
      recorder.start();
      setVoiceState('recording');
      current.timeout = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 20_000);
    } catch {
      stream?.getTracks().forEach((track) => track.stop());
      setVoiceState('idle');
      setVoiceError('Could not access your microphone. Check your browser permissions or type your request.');
    }
  }

  async function togglePlayback(id: string) {
    playback.current?.audio?.pause();
    if (playback.current?.id === id) {
      playback.current = null;
      setPlaying(null);
      return;
    }
    const current: { id: string; audio?: HTMLAudioElement } = { id };
    playback.current = current;
    setPlaying(id);
    setVoiceError('');
    try {
      const { audio } = await getAssistSpeech(id);
      if (!active.current || playback.current !== current) return;
      const source = new Audio(`data:audio/mpeg;base64,${audio}`);
      current.audio = source;
      source.onended = () => {
        if (playback.current === current) { playback.current = null; setPlaying(null); }
      };
      await source.play();
    } catch (error) {
      if (active.current && playback.current === current) {
        playback.current = null;
        setPlaying(null);
        setVoiceError(error instanceof Error ? error.message : 'Could not play the reply.');
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text || busyReply || !config.isSuccess || voiceState !== 'idle') return;
    setVoiceError('');
    setDraft('');
    setPendingQuestion({ text, time: new Date().toISOString() });
    send.mutate(text, {
      onError: () => setDraft((current) => current || text),
      onSettled: () => setPendingQuestion(null),
    });
  }

  async function download(turn: AssistTurn, format: ExportFormat) {
    setVoiceError('');
    try {
      const blob = await downloadAssistResult(turn.id, format);
      const template = turn.template_preview ?? (format === 'template' ? 'products' : undefined);
      downloadBlob(blob, template ? `billiq-${template}-template.xlsx` : `billiq-report.${format}`);
    } catch (error) {
      setVoiceError(error instanceof Error ? error.message : 'Could not download the file.');
    }
  }

  function compose(text: string) {
    setDraft(text);
    input.current?.focus();
  }

  function focusConversation(conversationId?: string) {
    setDraft('');
    setVoiceError('');
    setShowAttachments(false);
    setShowHistory(false);
    playback.current?.audio?.pause();
    playback.current = null;
    setPlaying(null);
    if (conversationId) openConversation(conversationId);
    else newConversation();
  }

  const startupIssue = assistStartupIssue(config.error ?? history.error);
  const ready = config.isSuccess && !startupIssue;
  const error = voiceError || review.error?.message || upload.error?.message || editMenu.error?.message || editPurchase.error?.message || send.error?.message;
  const canRecord = config.data?.capabilities.voice && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  const shortcuts = assistExamples(config.data, pathname);
  const attachments = ASSIST_DOCUMENTS.filter(({ capability }) => config.data?.capabilities[capability]);
  const initials = [user?.first_name?.[0], user?.last_name?.[0]].filter(Boolean).join('').toUpperCase() || 'Y';
  const busyComposer = busyReply || voiceState !== 'idle';
  const chatTitle = 'BillIQ AI Assist';

  return (
    <section className={cn('mx-auto grid h-full min-h-0 w-full grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden bg-card',
      !embedded && 'max-w-4xl rounded-2xl border shadow-sm')}>
      <header className={cn('flex items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-4', embedded && 'pr-12 sm:pr-12')}>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"><Sparkles size={18} aria-hidden="true" /></span>
          <div className="min-w-0">
            {embedded ? <p className="truncate text-sm font-semibold">{chatTitle}</p> : <h1 className="truncate text-sm font-semibold">{chatTitle}</h1>}
            {tenant?.company_name && <p className="truncate text-xs text-muted-foreground" dir="auto">{tenant.company_name}</p>}
          </div>
        </div>
        <div className="flex shrink-0 gap-0.5">
          <Button type="button" size="icon" variant={showHistory ? 'secondary' : 'ghost'} aria-label="Conversation history"
            title="Conversation history" aria-pressed={showHistory} disabled={!ready || busyComposer} onClick={() => setShowHistory((current) => !current)}>
            <History size={18} aria-hidden="true" />
          </Button>
          <Button type="button" size="icon" variant="ghost" aria-label="New chat" title="New chat"
            disabled={!ready || busyComposer} onClick={() => focusConversation()}>
            <SquarePen size={18} aria-hidden="true" />
          </Button>
        </div>
      </header>

      {startupIssue ? <div role="alert" className="flex flex-col items-center justify-center gap-2 overflow-auto bg-primary/5 p-5 text-center">
        <p className="font-semibold">{startupIssue.title}</p>
        <p className="text-sm text-muted-foreground">{startupIssue.detail}</p>
        {startupIssue.retry && <Button type="button" size="sm" variant="outline"
          onClick={() => void (config.isError ? config.refetch() : history.refetch())}>Retry</Button>}
      </div> : showHistory ? <nav aria-label="Conversation history" className="min-h-0 overflow-y-auto overscroll-contain bg-primary/5 p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <Button type="button" size="icon" variant="ghost" aria-label="Back to conversation" onClick={() => setShowHistory(false)}>
            <ArrowLeft size={18} aria-hidden="true" />
          </Button>
          <h2 className="text-sm font-semibold">Conversation history</h2>
        </div>
        {!conversations.length ? <p className="px-2 py-3 text-sm text-muted-foreground">No conversations yet.</p> :
          <ul className="mt-2 space-y-1.5">{conversations.map((conversation) => <li key={conversation.id}>
            <button type="button" aria-current={conversation.id === activeConversationId ? 'true' : undefined}
              className="flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-start text-sm hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:border-primary/50"
              onClick={() => focusConversation(conversation.id)}>
              <span className="truncate" dir="auto">{conversation.title}</span>
              <ChatTime value={conversation.updatedAt} includeDate />
            </button>
          </li>)}</ul>}
      </nav> : <div ref={scrollArea} role="log" aria-label="Chat messages" aria-live="polite" aria-relevant="additions text"
        onScroll={({ currentTarget }) => {
          followLatest.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight <= 24;
        }}
        className="min-h-0 overflow-y-auto overscroll-contain bg-primary/5 px-3 py-3 sm:p-4">
        <div ref={conversationContent} className="space-y-3 sm:space-y-4">
          {(config.isPending || (config.isSuccess && history.isLoading)) && <p role="status" className="text-sm text-muted-foreground">Loading BillIQ AI Assist…</p>}
          {config.isSuccess && !history.isLoading && !history.isError && !turns.length && !busyReply &&
            <p className="px-1 py-2 text-sm text-muted-foreground">Ask about sales, products or inventory in BillIQ.</p>}
          {config.isSuccess && [...turns].reverse().map((turn) => <div key={turn.id} className="space-y-2.5">
            {turn.question && <ChatMessage from="user" initials={initials} time={turn.question_at ?? turn.created_at}>
              <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{turn.question}</p>
            </ChatMessage>}
            <ChatMessage from="assistant" time={turn.answered_at ?? turn.created_at}
              wide={!!(turn.sales || turn.table || turn.review || turn.setting || turn.import || turn.purchase)}>
              <AiAssistResponse turn={turn} busy={review.isPending} onReview={(confirm) => review.mutate({ id: turn.id, confirm })} onSuggestion={compose} onNavigate={onNavigate}
                onSpeak={config.data.speech && voiceState === 'idle' ? () => void togglePlayback(turn.id) : undefined}
                playing={playing === turn.id} onExport={(format) => void download(turn, format)}>
                {turn.import && <MenuImportReview turn={turn} busy={review.isPending || editMenu.isPending}
                  onEdit={(row) => editMenu.mutateAsync({ id: turn.id, revision: turn.import!.revision, row: { row: row.row, values: row.values, include: row.include } })}
                  onConfirm={() => review.mutate({ id: turn.id, confirm: true, revision: turn.import?.revision })}
                  onCancel={() => review.mutate({ id: turn.id, confirm: false })} onDownload={() => void download(turn, 'template')} />}
                {turn.purchase && <PurchaseReview turn={turn} busy={review.isPending || editPurchase.isPending}
                  onSave={(receipt) => editPurchase.mutateAsync({ id: turn.id, revision: turn.purchase!.revision, receipt })}
                  onConfirm={() => review.mutate({ id: turn.id, confirm: true, revision: turn.purchase?.revision })}
                  onCancel={() => review.mutate({ id: turn.id, confirm: false })} />}
              </AiAssistResponse>
            </ChatMessage>
          </div>)}
          {busyReply && pendingQuestion && <ChatMessage from="user" initials={initials} time={pendingQuestion.time}>
            <p className="whitespace-pre-wrap wrap-anywhere" dir="auto">{pendingQuestion.text}</p>
          </ChatMessage>}
          {busyReply && <ChatMessage from="assistant">
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden="true" />
              {upload.isPending ? 'Preparing your document review…' : 'BillIQ AI Assist is replying…'}
            </p>
          </ChatMessage>}
        </div>
      </div>}

      {(!showHistory || error) && <footer className="min-w-0 space-y-2 border-t bg-card px-3 py-2.5 sm:px-4">
        {error && <div className="flex items-center gap-1.5">
          <p role="alert" className="min-w-0 flex-1 rounded-lg bg-destructive/5 p-2 text-xs wrap-anywhere text-destructive">{error}</p>
        </div>}
        {ready && !showHistory && <>
          {!!shortcuts.length && <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" aria-label="Suggested prompts">
            {(showShortcuts ? shortcuts : shortcuts.slice(0, 4)).map((prompt) => <Button key={prompt} type="button" size="sm" variant="outline"
              className="h-8 shrink-0 rounded-lg bg-primary/5 px-2.5 text-xs" onClick={() => compose(prompt)}>{prompt}</Button>)}
            {shortcuts.length > 4 && <Button type="button" size="sm" variant="ghost" className="h-8 shrink-0 text-xs"
              aria-expanded={showShortcuts} onClick={() => setShowShortcuts((current) => !current)}>{showShortcuts ? 'Fewer shortcuts' : 'More shortcuts'}</Button>}
          </div>}
          <form onSubmit={submit} className="rounded-xl border bg-background p-2 focus-within:border-primary/50 sm:px-2.5">
            {!!attachments.length && <input ref={fileInput} type="file" className="hidden" onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file || busyComposer) return;
              setVoiceError('');
              setPendingQuestion({ text: file.name, time: new Date().toISOString() });
              const form = new FormData();
              form.append('file', file);
              upload.mutate({ kind: documentKind.current, form }, { onSettled: () => setPendingQuestion(null) });
            }} />}
            <textarea ref={input} aria-label="Ask BillIQ AI Assist" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1200} rows={2}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              className="block w-full resize-none bg-transparent px-1 py-0.5 text-sm outline-none" placeholder="Ask about your business…" />
            {showAttachments && <div role="group" aria-label="Attachment types" className="mb-1 flex flex-wrap gap-1 rounded-lg bg-primary/5 p-1">
              {attachments.map(({ kind, label, tabular }) => <Button key={kind} type="button" size="sm" variant="ghost" disabled={busyComposer} onClick={() => {
                const field = fileInput.current;
                if (!field) return;
                documentKind.current = kind;
                field.accept = tabular ? '.xlsx,.csv' : '.xlsx,.csv,.pdf,.png,.jpg,.jpeg,.webp';
                setShowAttachments(false);
                field.click();
              }}>{label}</Button>)}
            </div>}
            <div className="flex flex-wrap items-center justify-between gap-1">
              <div className="flex min-w-0 flex-wrap items-center gap-0.5">
                {!!attachments.length && <Button type="button" size="icon" variant="ghost" className="text-muted-foreground" aria-label="Attach a document"
                  title="Attach a document" aria-expanded={showAttachments} disabled={busyComposer} onClick={() => setShowAttachments((current) => !current)}>
                  <Paperclip size={17} aria-hidden="true" />
                </Button>}
                <Button type="button" size="icon" variant="ghost" className="text-muted-foreground" aria-label={voiceState === 'recording' ? 'Stop recording' : 'Record a request'}
                  title={canRecord ? 'Record a request' : 'Voice input unavailable'} disabled={!canRecord || busyReply || voiceState === 'starting' || voiceState === 'transcribing'}
                  onClick={() => void toggleVoice()}>
                  {voiceState === 'recording' ? <Square size={16} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
                </Button>
                {voiceState !== 'idle' && <span role="status" className="text-xs text-muted-foreground">{voiceState === 'recording' ? 'Recording…' : voiceState === 'transcribing' ? 'Preparing transcript…' : 'Opening microphone…'}</span>}
                {voiceState === 'recording' && <Button type="button" variant="ghost" size="sm" onClick={() => {
                  const current = recording.current;
                  if (current) { current.discard = true; current.recorder.stop(); }
                  setVoiceState('idle');
                }}>Discard recording</Button>}
              </div>
              <Button type="submit" className="ms-auto shrink-0 rounded-lg" disabled={!draft.trim() || busyComposer}>
                Send <Send size={16} aria-hidden="true" />
              </Button>
            </div>
          </form>
        </>}
      </footer>}
    </section>
  );
}

function ChatTime({ value, includeDate = false }: { value: string; includeDate?: boolean }) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return <time className="shrink-0 text-xs font-normal text-muted-foreground" dateTime={value} title={date.toLocaleString()}>
    {includeDate ? date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
  </time>;
}

function ChatMessage({ from, initials, time, children, wide = false }: {
  from: 'user' | 'assistant';
  initials?: string;
  time?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  const own = from === 'user';
  return <div dir="ltr" className={cn('flex min-w-0 gap-1.5 sm:gap-2', !own && 'flex-row-reverse')}>
    <span aria-hidden="true" className={cn('grid size-6 shrink-0 place-items-center rounded-lg text-[10px] font-semibold sm:size-7',
      own ? 'bg-primary/10 text-primary' : 'bg-primary text-primary-foreground')}>{own ? initials : <Sparkles size={14} />}</span>
    <div className={cn('min-w-0 space-y-1', own ? 'max-w-[82%]' : 'flex max-w-[calc(100%-2rem)] flex-col items-end sm:max-w-[90%]',
      wide && 'w-full')}>
      <div className={cn('flex items-center gap-1.5 text-xs font-semibold', !own && 'justify-end')}>
        <span>{own ? 'You' : 'BillIQ AI Assist'}</span>{time && <ChatTime value={time} />}
      </div>
      {own ? <div className="w-fit rounded-xl rounded-tl-sm bg-primary/10 px-3 py-2 text-sm">{children}</div> :
        <article aria-label="AI reply" className={cn('min-w-0 max-w-full space-y-3 rounded-xl rounded-tr-sm border bg-card px-3 py-2.5 text-sm shadow-xs sm:px-4',
          wide ? 'w-full' : 'w-fit')}>{children}</article>}
    </div>
  </div>;
}
