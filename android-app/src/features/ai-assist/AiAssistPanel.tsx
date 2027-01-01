import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { AudioModule, RecordingPresets, useAudioPlayer, useAudioRecorder } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { getDocumentAsync } from 'expo-document-picker';
import { isAvailableAsync, shareAsync } from 'expo-sharing';
import { ASSIST_DOCUMENTS, assistExamples, assistMoney, assistReportPrompt, assistStartupIssue, getAssistExport, getAssistSpeech, transcribeAssistAudio, type AssistTurn, type DocumentKind, type ExportFormat } from '@/features/ai-assist/api';
import { useAiAssist } from '@/features/ai-assist/useAiAssist';
import { assistTextBlocks, assistTextParts } from '@/features/ai-assist/formatText';
import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { Header } from '~/components/chrome';
import { AppText, Button, Row } from '~/components/ui';
import { useAuthStore } from '~/lib/session';
import { colors, fonts, radius, space } from '~/theme';
import { MenuImportReview } from './MenuImportReview';
import { PurchaseReview } from './PurchaseReview';
import { AssistChartCard } from './AssistChartCard';

const workflowLinks = {
  billing: { path: '/billing', flag: 'android_billing', label: 'Open Billing' },
  kitchen: { path: '/kitchen', flag: 'android_kitchen', label: 'Open Kitchen' },
  products: { path: '/menu', flag: 'android_products', label: 'Open Menu' },
  reports: { path: '/dashboard', flag: 'android_overview', label: 'Open Overview' },
} as const;

function removeRecording(uri: string | null) {
  if (!uri) return;
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The operating system may have already cleared the recorder's cache file.
  }
}

async function shareAssistExport(id: string, format: ExportFormat, active: () => boolean) {
  if (!await isAvailableAsync()) throw new Error('File export is unavailable on this device.');
  const exported = await getAssistExport(id, format);
  if (!active()) return;
  const extension = format === 'pdf' ? 'pdf' : 'xlsx';
  const file = new File(Paths.cache, `billiq-${Date.now()}.${extension}`);
  try {
    file.create();
    await file.write(exported.content, { encoding: 'base64' });
    if (active()) await shareAsync(file.uri, { mimeType: exported.mime_type });
  } finally {
    removeRecording(file.uri);
  }
}

export function AiAssistPanel({ onClose, pathname }: { onClose?: () => void; pathname?: string }) {
  const user = useAuthStore((state) => state.user);
  const { data: featureFlags } = useFeatureFlags();
  const enabled = featureFlags?.ai_assistance === true && (user?.role === 'owner' || user?.role === 'manager');
  const { config, history, send, review, upload, editMenu, editPurchase, turns, conversations,
    activeConversationId, openConversation, newConversation } = useAiAssist(user?.id, enabled);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const player = useAudioPlayer(null);
  const alive = useRef(true);
  const recording = useRef(false);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [draft, setDraft] = useState('');
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [expandedReview, setExpandedReview] = useState<string | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [voiceError, setVoiceError] = useState('');
  const [playing, setPlaying] = useState<string | null>(null);
  const playbackId = useRef<string | null>(null);
  const conversation = useRef<ComponentRef<typeof ScrollView>>(null);
  const shouldFollow = useRef(true);
  const busy = send.isPending || upload.isPending;
  const latestTurn = turns[0]?.id;

  useEffect(() => {
    if (showHistory) return;
    shouldFollow.current = true;
    const frame = requestAnimationFrame(() => conversation.current?.scrollToEnd({ animated: !!latestTurn }));
    return () => cancelAnimationFrame(frame);
  }, [activeConversationId, busy, latestTurn, showHistory]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timeout.current);
      if (recording.current) {
        recording.current = false;
        void recorder.stop().catch(() => {}).finally(() => removeRecording(recorder.uri));
      }
      playbackId.current = null;
    };
  }, [recorder]);

  async function stopRecording(discard: boolean) {
    if (!recording.current) return;
    recording.current = false;
    clearTimeout(timeout.current);
    setVoiceStatus(discard ? 'idle' : 'transcribing');
    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri;
      if (discard || !alive.current) return;
      if (!uri) throw new Error('No recording was saved. Try again.');
      const form = new FormData();
      form.append('file', { uri, name: 'request.m4a', type: 'audio/mp4' } as unknown as Blob);
      const transcript = await transcribeAssistAudio(form);
      if (alive.current) setDraft(transcript.text);
    } catch (error) {
      if (alive.current && !discard) setVoiceError(error instanceof Error ? error.message : 'Could not transcribe the recording.');
    } finally {
      removeRecording(uri ?? recorder.uri);
      if (alive.current) setVoiceStatus('idle');
    }
  }

  async function toggleRecording() {
    if (recording.current) { await stopRecording(false); return; }
    setVoiceError('');
    setVoiceStatus('starting');
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Microphone access is off. You can type your request.');
      if (!alive.current) return;
      player.pause();
      setPlaying(null);
      playbackId.current = null;
      await recorder.prepareToRecordAsync();
      if (!alive.current) {
        await recorder.stop().catch(() => {});
        removeRecording(recorder.uri);
        return;
      }
      recorder.record({ forDuration: 21 });
      recording.current = true;
      setVoiceStatus('recording');
      timeout.current = setTimeout(() => void stopRecording(false), 20_000);
    } catch (error) {
      if (!alive.current) return;
      setVoiceError(error instanceof Error ? error.message : 'Could not start the microphone.');
      setVoiceStatus('idle');
    }
  }

  async function togglePlayback(id: string) {
    player.pause();
    if (playbackId.current === id) {
      playbackId.current = null;
      setPlaying(null);
      return;
    }
    playbackId.current = id;
    setPlaying(id);
    setVoiceError('');
    try {
      const { audio } = await getAssistSpeech(id);
      if (!alive.current || playbackId.current !== id) return;
      player.replace({ uri: `data:audio/mpeg;base64,${audio}` });
      player.play();
    } catch (error) {
      if (alive.current && playbackId.current === id) {
        playbackId.current = null;
        setPlaying(null);
        setVoiceError(error instanceof Error ? error.message : 'Could not play the reply.');
      }
    }
  }

  async function pickDocument(kind: DocumentKind, tabular: boolean) {
    setVoiceError('');
    let uri: string | null = null;
    try {
      const type = ['text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
      if (!tabular) type.push('application/pdf', 'image/jpeg', 'image/png', 'image/webp');
      const result = await getDocumentAsync({ type, copyToCacheDirectory: true });
      if (result.canceled) return;
      const asset = result.assets[0];
      uri = asset.uri;
      const form = new FormData();
      form.append('file', { uri, name: asset.name, type: asset.mimeType || 'application/octet-stream' } as unknown as Blob);
      await upload.mutateAsync({ kind, form });
    } catch (error) {
      if (alive.current) setVoiceError(error instanceof Error ? error.message : 'Could not import the selected file.');
    } finally {
      removeRecording(uri);
    }
  }

  async function download(id: string, format: ExportFormat) {
    setVoiceError('');
    try {
      await shareAssistExport(id, format, () => alive.current);
    } catch (error) {
      if (alive.current) setVoiceError(error instanceof Error ? error.message : 'Could not export the report.');
    }
  }

  const startupIssue = assistStartupIssue(config.error ?? history.error);
  const ready = enabled && config.isSuccess && !startupIssue;
  const error = voiceError || review.error?.message || upload.error?.message || editMenu.error?.message || editPurchase.error?.message || send.error?.message;
  const shortcuts = assistExamples(config.data, pathname);
  const attachments = ASSIST_DOCUMENTS.filter(({ capability }) => config.data?.capabilities[capability]);
  const reviewTurn = turns.find((turn) => turn.id === expandedReview);

  function renderDocumentReview(turn: AssistTurn) {
    if (turn.import) return <MenuImportReview turn={turn} busy={review.isPending || editMenu.isPending}
      onSave={(row) => editMenu.mutateAsync({ id: turn.id, revision: turn.import!.revision, row: { row: row.row, values: row.values, include: row.include } })}
      onConfirm={() => review.mutate({ id: turn.id, confirm: true, revision: turn.import?.revision })}
      onCancel={() => review.mutate({ id: turn.id, confirm: false })} onDownload={() => void download(turn.id, 'template')} />;
    if (turn.purchase) return <PurchaseReview turn={turn} busy={review.isPending || editPurchase.isPending}
      onSave={(receipt) => editPurchase.mutateAsync({ id: turn.id, revision: turn.purchase!.revision, receipt })}
      onConfirm={() => review.mutate({ id: turn.id, confirm: true, revision: turn.purchase?.revision })}
      onCancel={() => review.mutate({ id: turn.id, confirm: false })} />;
    return null;
  }

  function changeChat(id?: string) {
    if (id) openConversation(id);
    else newConversation();
    setShowHistory(false);
    setShowAttachments(false);
    setExpandedReview(null);
    setVoiceError('');
    setDraft('');
    send.reset();
    upload.reset();
  }

  const headerActions = <Row style={styles.headerActions}>
    <Button icon="clock" size="sm" variant="ghost" accessibilityLabel={showHistory ? 'Back to conversation' : 'Chat history'}
      disabled={!ready || busy || voiceStatus !== 'idle'} onPress={() => setShowHistory(!showHistory)} />
    <Button icon="edit-3" size="sm" variant="ghost" accessibilityLabel="New chat" disabled={!ready || busy || voiceStatus !== 'idle'} onPress={() => changeChat()} />
    {onClose && <Button icon="x" size="sm" variant="ghost" accessibilityLabel="Close BillIQ AI Assist" onPress={onClose} />}
  </Row>;

  return (
    <SafeAreaView style={styles.screen} edges={onClose ? [] : ['top', 'bottom']}>
      {onClose ? <Row style={styles.dialogHeader}>
        <View style={styles.headerIcon}>
          <MaterialCommunityIcons name="robot-outline" size={21} color={colors.primaryForeground} />
        </View>
        <View style={styles.headerTitle}>
          <AppText variant="label" numberOfLines={1} style={styles.headerName}>BillIQ AI Assist</AppText>
          <AppText variant="caption" numberOfLines={1}>Business assistant</AppText>
        </View>
        {headerActions}
      </Row> : <Header title="BillIQ AI Assist" subtitle="Business assistant" back right={headerActions} />}
      <ScrollView ref={conversation} style={styles.conversation} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}
        onContentSizeChange={() => {
          if (!showHistory && shouldFollow.current) {
            conversation.current?.scrollToEnd({ animated: false });
            shouldFollow.current = false;
          }
        }}>
        {!enabled && <AppText>AI Assist is unavailable for this account.</AppText>}
        {enabled && startupIssue && <View style={styles.welcome} accessibilityRole="alert">
          <MaterialCommunityIcons name="cloud-off-outline" size={26} color={colors.primary} />
          <AppText variant="heading" style={styles.startupText}>{startupIssue.title}</AppText>
          <AppText variant="caption" style={styles.startupText}>{startupIssue.detail}</AppText>
          {startupIssue.retry && <Button size="sm" title="Retry" variant="outline"
            onPress={() => void (config.isError ? config.refetch() : history.refetch())} />}
        </View>}
        {enabled && (config.isPending || (config.isSuccess && history.isPending)) && <Row style={styles.actions}>
          <ActivityIndicator color={colors.primary} /><AppText variant="caption">Loading AI Assist…</AppText>
        </Row>}
        {ready && <>
          {showHistory ? <>
            <AppText variant="heading">Chat history</AppText>
            {!conversations.length && !history.isPending && <AppText variant="caption">Your conversations will appear here.</AppText>}
            {conversations.map(({ id, title, updatedAt }) => <Pressable key={id} accessibilityRole="button"
              accessibilityState={{ selected: id === activeConversationId }} onPress={() => changeChat(id)}
              style={[styles.historyRow, id === activeConversationId && styles.selectedHistory]}>
              <AppText variant="label" numberOfLines={2}>{title}</AppText>
              <AppText variant="caption">{new Date(updatedAt).toLocaleDateString()}</AppText>
            </Pressable>)}
          </> : <>
          {!turns.length && !busy && history.isSuccess && <View style={styles.welcome}>
            <MaterialCommunityIcons name="robot-outline" size={26} color={colors.primary} />
            <AppText variant="heading">How can I help?</AppText>
            <AppText variant="caption">Ask about your sales, products or billing.</AppText>
          </View>}
          {[...turns].reverse().map((turn) => <View key={turn.id} style={styles.turn}>
            {turn.question && <ChatBubble text={turn.question} at={turn.question_at ?? turn.created_at} user />}
            <ChatBubble at={turn.answered_at ?? turn.created_at}>
            <TurnCard turn={turn} busy={review.isPending}
            onReview={(confirm) => review.mutate({ id: turn.id, confirm })} setDraft={setDraft}
            onSpeak={config.data.speech && voiceStatus === 'idle' ? () => void togglePlayback(turn.id) : undefined} playing={playing === turn.id} onExport={(format) => void download(turn.id, format)}>
            {(turn.import?.rows.length ?? turn.purchase?.receipt.lines.length ?? 0) > 4
              ? <Button size="sm" variant="outline" title="Open full-screen review"
                disabled={busy || voiceStatus !== 'idle'} onPress={() => setExpandedReview(turn.id)} />
              : renderDocumentReview(turn)}
            {turn.workflow && featureFlags?.[workflowLinks[turn.workflow].flag] &&
              <Button size="sm" title={workflowLinks[turn.workflow].label} variant="outline" onPress={() => {
                const workflow = turn.workflow && workflowLinks[turn.workflow];
                if (!workflow) return;
                onClose?.();
                router.push(workflow.path);
              }} />}
            </TurnCard>
            </ChatBubble>
          </View>)}
          {busy && <>
            <ChatBubble user text={send.isPending ? send.variables : 'Review attachment'} />
            <ChatBubble>
              <Row style={styles.actions} accessibilityLiveRegion="polite">
                <ActivityIndicator size="small" color={colors.primary} />
                <AppText variant="caption">{upload.isPending ? 'Preparing your file…' : 'BillIQ is typing…'}</AppText>
              </Row>
            </ChatBubble>
          </>}
          </>}
        </>}
      </ScrollView>
      <View style={styles.footer}>
        {error && <Row style={styles.actions}>
          <AppText accessibilityRole="alert" style={styles.error}>{error}</AppText>
        </Row>}
        {ready && <>
          {!!shortcuts.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.shortcutStrip}>
            {(showShortcuts ? shortcuts : shortcuts.slice(0, 4)).map((example) => <Button key={example} size="sm" title={example}
              variant="outline" disabled={busy} onPress={() => { setDraft(example); setShowHistory(false); }} />)}
            {shortcuts.length > 4 && <Button size="sm" title={showShortcuts ? 'Fewer shortcuts' : 'More shortcuts'}
              variant="ghost" onPress={() => setShowShortcuts(!showShortcuts)} />}
          </ScrollView>}
          <View style={styles.composer}>
            <TextInput multiline value={draft} onChangeText={setDraft} editable={!busy} maxLength={1200}
              onFocus={() => setShowHistory(false)} placeholder="Ask BillIQ AI Assist…" accessibilityLabel="Ask BillIQ AI Assist"
              placeholderTextColor={colors.mutedForeground} style={styles.input} />
            {showAttachments && <Row style={styles.actions}>
              {attachments.map(({ kind, label, tabular }) => <Button key={kind} size="sm" title={label}
                accessibilityLabel={`Import ${label.toLowerCase()} file`} variant="outline" disabled={busy}
                onPress={() => { setShowAttachments(false); setShowHistory(false); void pickDocument(kind, tabular); }} />)}
            </Row>}
            <Row style={styles.composerActions}>
              <Row style={styles.actions}>
                <Button accessibilityLabel="Attach a file" icon="paperclip" size="sm" variant="ghost" disabled={!attachments.length || busy}
                  onPress={() => setShowAttachments(!showAttachments)} />
                <Button accessibilityLabel={voiceStatus === 'recording' ? 'Stop recording' : 'Record a request'}
                  icon={voiceStatus === 'recording' ? 'square' : 'mic'} size="sm" variant="ghost"
                  disabled={!config.data.capabilities.voice || busy || voiceStatus === 'transcribing' || voiceStatus === 'starting'}
                  onPress={() => { setShowHistory(false); void toggleRecording(); }} />
                {voiceStatus === 'recording' && <Button size="sm" title="Discard" variant="ghost" onPress={() => void stopRecording(true)} />}
              </Row>
              <Button title="Send" icon="send" size="sm" loading={send.isPending} disabled={!draft.trim() || busy || voiceStatus !== 'idle'}
                onPress={() => { setVoiceError(''); setShowHistory(false); setShowAttachments(false); send.mutate(draft.trim(), { onSuccess: () => setDraft('') }); }} />
            </Row>
            {voiceStatus !== 'idle' && <AppText variant="caption" accessibilityLiveRegion="polite">
              {voiceStatus === 'recording' ? 'Recording…' : voiceStatus === 'transcribing' ? 'Preparing transcript…' : 'Opening microphone…'}
            </AppText>}
          </View>
        </>}
      </View>
      {reviewTurn && ready && <Modal visible animationType="slide" onRequestClose={() => setExpandedReview(null)}>
        <SafeAreaView style={styles.screen}>
          <Header title={reviewTurn.purchase ? 'Review supplier invoice' : 'Review product changes'} right={
            <Button icon="x" size="sm" variant="ghost" accessibilityLabel="Close full-screen review" onPress={() => setExpandedReview(null)} />
          } />
          <ScrollView style={styles.conversation} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {error && <AppText accessibilityRole="alert" color={colors.destructive}>{error}</AppText>}
            {renderDocumentReview(reviewTurn)}
          </ScrollView>
        </SafeAreaView>
      </Modal>}
    </SafeAreaView>
  );
}

function ChatBubble({ text, user = false, at, children }: { text?: string; user?: boolean; at?: string; children?: ReactNode }) {
  const timestamp = at && new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return <View style={[styles.bubbleGroup, user ? styles.userGroup : styles.assistantGroup]}>
    <Row style={[styles.bubbleMeta, !user && styles.assistantMeta]}>
      <View style={[styles.avatar, user && styles.userAvatar]}>
        <MaterialCommunityIcons name={user ? 'account-outline' : 'robot-outline'} size={16} color={user ? colors.accentForeground : colors.primaryForeground} />
      </View>
      <AppText variant="label">{user ? 'You' : 'BillIQ AI Assist'}</AppText>
      {timestamp && <AppText variant="caption">{timestamp}</AppText>}
    </Row>
    {user ? <View style={styles.userBubble}><AppText>{text}</AppText></View> : <View style={styles.assistantBubble}>{children}</View>}
  </View>;
}

function inlineReply(value: string) {
  return assistTextParts(value).map(({ text, bold }, index) =>
    bold ? <AppText key={index} style={styles.strong}>{text}</AppText> : text);
}

function FormattedReply({ value, label = false }: { value: string; label?: boolean }) {
  return <View style={styles.formattedReply}>
    {assistTextBlocks(value).map(({ bullets, lines }, index) => bullets
      ? <View key={index} style={styles.formattedReply}>
        {lines.map((line, item) => <AppText key={item}>• {inlineReply(line)}</AppText>)}
      </View>
      : <AppText key={index} variant={label ? 'label' : 'body'}>{inlineReply(lines.join('\n'))}</AppText>)}
  </View>;
}

function TurnCard({ turn, busy, onReview, setDraft, onSpeak, playing, onExport, children }: { turn: AssistTurn; busy: boolean; onReview: (confirm: boolean) => void; setDraft: (text: string) => void; onSpeak?: () => void; playing: boolean; onExport: (format: ExportFormat) => void; children?: ReactNode }) {
  const { sales, review } = turn;
  const setting = turn.setting;
  return (
    <View style={styles.card}>
      <FormattedReply value={turn.message} label />
      {!!turn.suggestions?.length && <Row style={styles.actions}>{turn.suggestions.map((text) => <Button key={text} size="sm" title={text} variant="outline" onPress={() => setDraft(text)} />)}</Row>}
      {turn.items?.map((item) => <Row style={styles.result} key={item.code}>
        <AppText style={styles.product}>{item.name} · {item.code}</AppText><AppText>{assistMoney(item.price, turn.currency ?? 'INR')}</AppText>
      </Row>)}
      {turn.steps?.map((step, index) => <AppText key={index}>• {inlineReply(step)}</AppText>)}
      {turn.draft && <View style={styles.review}><FormattedReply value={turn.draft} /></View>}
      {turn.table && <>
        {turn.table.from && <AppText variant="caption">{turn.table.from} to {turn.table.to}</AppText>}
        {turn.table.chart && <AssistChartCard chart={turn.table.chart} />}
        <ScrollView horizontal>
          <View>
            <Row style={styles.tableRow}>{turn.table.headers.map((head) => <AppText key={head} variant="label" style={styles.cell}>{head}</AppText>)}</Row>
            {turn.table.rows.map((row, index) => <Row key={index} style={styles.tableRow}>{row.map((cell, column) => <AppText key={column} variant="caption" style={styles.cell}>{typeof cell === 'number' ? cell.toLocaleString() : cell}</AppText>)}</Row>)}
          </View>
        </ScrollView>
        {!turn.table.rows.length && <AppText variant="caption">No matching records.</AppText>}
        <AppText variant="caption">{turn.table.note}</AppText>
        <Row style={styles.actions}>
          <Button size="sm" variant="outline" title={turn.template_preview ? 'Export template' : 'Excel'} onPress={() => onExport('xlsx')} />
          {!turn.template_preview && <Button size="sm" variant="outline" title="PDF" onPress={() => onExport('pdf')} />}
          {turn.report_options && <Button size="sm" variant="outline" title="Edit report request" onPress={() => {
            if (turn.report_options) setDraft(assistReportPrompt(turn.report_options));
          }} />}
        </Row>
      </>}
      {sales && <>
        <AppText variant="caption">{sales.from} – {sales.to}</AppText>
        <Row style={styles.actions}>
          <Metric label="Net sales" value={assistMoney(sales.net_sales, sales.currency)} />
          <Metric label="Orders" value={sales.orders.toLocaleString()} />
          <Metric label="Average order" value={assistMoney(sales.average_order, sales.currency)} />
        </Row>
      </>}
      {review && <View style={styles.review}>
        <AppText variant="label">{review.target} · {review.field}</AppText>
        <AppText variant="caption">{review.account} · {review.effect}</AppText>
        <Comparison before={assistMoney(review.before, review.currency)} after={assistMoney(review.after, review.currency)} />
        {turn.status === 'pending' ? <Row style={styles.actions}>
          <Button size="sm" title="Confirm changes" disabled={busy} onPress={() => onReview(true)} />
          <Button size="sm" title="Cancel" variant="outline" disabled={busy} onPress={() => onReview(false)} />
        </Row> : <AppText variant="caption">{turn.status}</AppText>}
      </View>}
      {setting && <View style={styles.review}>
        <AppText variant="label">{setting.field} · {setting.target}</AppText>
        <Comparison before={setting.before} after={setting.after} /><AppText variant="caption">{setting.effect}</AppText>
        {turn.status === 'pending' ? <Row style={styles.actions}><Button size="sm" title="Confirm changes" disabled={busy} onPress={() => onReview(true)} />
          <Button size="sm" variant="outline" title="Cancel" disabled={busy} onPress={() => onReview(false)} /></Row> : <AppText variant="caption">{turn.status}</AppText>}
      </View>}
      {children}
      {onSpeak && <Button size="sm" variant="outline" icon={playing ? 'square' : 'volume-2'} title={playing ? 'Stop AI voice' : 'Play AI voice'} onPress={onSpeak} />}
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={styles.metric}><AppText variant="caption">{label}</AppText><AppText variant="label">{value}</AppText></View>;
}

function Comparison({ before, after }: { before: string; after: string }) {
  return <Row style={styles.actions}><Metric label="Current" value={before} /><Metric label="Proposed" value={after} /></Row>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  dialogHeader: { gap: space.sm, backgroundColor: colors.background, borderBottomWidth: 1, borderColor: colors.border, padding: space.md },
  headerTitle: { flex: 1, minWidth: 0 },
  headerName: { fontSize: 15 },
  headerIcon: { width: 32, height: 32, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  headerActions: { gap: space.xs, flexShrink: 0 },
  conversation: { flex: 1, minHeight: 0 },
  content: { padding: space.md, gap: space.md, width: '100%', maxWidth: 760, alignSelf: 'center' },
  footer: { borderTopWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  shortcutStrip: { paddingHorizontal: space.md, paddingTop: space.sm, gap: space.sm },
  composer: { margin: space.md, padding: space.sm, gap: space.xs, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  composerActions: { justifyContent: 'space-between', gap: space.sm },
  input: { color: colors.foreground, paddingHorizontal: space.sm, paddingVertical: space.xs, minHeight: 36, maxHeight: 98, textAlignVertical: 'top' },
  error: { flex: 1, color: colors.destructive, paddingHorizontal: space.md, paddingTop: space.sm },
  actions: { gap: space.sm, flexWrap: 'wrap' },
  welcome: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxl },
  startupText: { textAlign: 'center' },
  turn: { gap: space.md },
  bubbleGroup: { gap: space.xs, maxWidth: '94%' },
  userGroup: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  assistantGroup: { alignSelf: 'flex-end', alignItems: 'flex-end', minWidth: 0 },
  bubbleMeta: { gap: space.xs },
  assistantMeta: { flexDirection: 'row-reverse' },
  avatar: { width: 25, height: 25, backgroundColor: colors.primary, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  userAvatar: { backgroundColor: colors.accent },
  userBubble: { backgroundColor: colors.accent, borderRadius: radius.xl, borderTopLeftRadius: 4, padding: space.md },
  assistantBubble: { maxWidth: '100%', padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, borderTopRightRadius: 4, backgroundColor: colors.card },
  historyRow: { padding: space.md, gap: space.xs, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, backgroundColor: colors.card },
  selectedHistory: { borderColor: colors.primary, backgroundColor: colors.accent },
  card: { gap: space.sm, minWidth: 0 },
  formattedReply: { gap: space.xs },
  strong: { fontFamily: fonts.bold },
  metric: { flexGrow: 1, padding: space.sm, borderRadius: radius.md, backgroundColor: colors.accent, gap: space.xs },
  result: { gap: space.sm, justifyContent: 'space-between' },
  product: { flex: 1 },
  review: { padding: space.md, borderRadius: radius.lg, gap: space.sm, backgroundColor: colors.muted },
  tableRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border, alignItems: 'flex-start' },
  cell: { width: 136, paddingVertical: space.sm, paddingRight: space.md },
});
