import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Alert, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createTeamMember, listTeamMembers, updateProfile } from '@/features/auth/api';
import { useWaiterDesk } from '@/features/waiter/useWaiterDesk';
import * as api from '@/features/waiter/api';
import { Header } from '~/components/chrome';
import { ProductCover } from '~/components/ProductThumb';
import { AppText, Avatar, Button, Card, Field, Row, Segmented } from '~/components/ui';
import { ProductViewPicker, useProductView } from '~/features/order/productView';
import { toast } from '~/components/toast';
import { useAuthStore } from '~/lib/session';
import { printInvoiceReceipt } from '~/lib/printing/receipt';
import { errorMessage } from '~/lib/format';
import { columnsFor, useLayout } from '~/lib/layout';
import { colors, space } from '~/theme';

const surface = { flex: 1, backgroundColor: colors.canvas };
const content = { padding: space.md, gap: space.md, paddingBottom: space.xl };
const periodOptions = api.periods.map((p) => ({ ...p }));

function print(id: string) {
  void printInvoiceReceipt(id).then((result) => {
    if (result.ok) toast.success('Receipt sent to printer');
    else toast.warning(result.message);
  }).catch((error: unknown) => toast.error(errorMessage(error, 'Could not print receipt')));
}

function Issue({ error, retry }: { error: unknown; retry?: () => void }) {
  return <Card style={{ gap: space.sm }}>
    <AppText accessibilityRole="alert" color={colors.destructive}>{errorMessage(error, 'Could not load. Please try again.')}</AppText>
    {retry && <Button title="Retry" variant="outline" onPress={retry} />}
  </Card>;
}

function Report({ personal }: { personal: boolean }) {
  const user = useAuthStore((s) => s.user);
  const [period, setPeriod] = useState<api.Period>('today');
  const [selected, setSelected] = useState<string>();
  const report = useQuery({
    queryKey: ['waiter', user?.id, 'report', personal, period, selected],
    queryFn: () => personal ? api.overview(period) : api.performance('android', period, selected),
    refetchInterval: personal ? 12000 : false,
  });
  const data = report.data;
  return <View style={{ gap: space.md }}>
    <Segmented options={periodOptions} value={period} onChange={setPeriod} />
    {report.isPending ? <AppText>Loading report…</AppText> : report.isError || !data ? <Issue error={report.error} retry={() => void report.refetch()} /> : <>
      <Card style={{ gap: space.xs, backgroundColor: colors.accent }}>
        <AppText variant="label">Net billed</AppText>
        <AppText variant="title">{api.amount(data.waiters.reduce((sum, row) => sum + row.net_billed, 0), data.currency)}</AppText>
      </Card>
      <Row style={{ gap: space.sm }}>
        <Card style={{ flex: 1, minWidth: 0 }}><AppText>Bills served</AppText><AppText variant="title">{data.waiters.reduce((sum, row) => sum + row.bills_served, 0)}</AppText></Card>
        <Card style={{ flex: 1, minWidth: 0 }}><AppText>{personal ? 'Orders opened' : 'Active waiters'}</AppText><AppText variant="title">{personal ? data.waiters[0]?.orders_opened ?? 0 : data.waiters.filter((row) => row.active).length}</AppText></Card>
      </Row>
      {!personal && <>
        <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
          <AppText variant="subheading">Waiter breakdown</AppText>
          {!!selected && <Button variant="outline" size="sm" title="All waiters" onPress={() => setSelected(undefined)} />}
        </Row>
        {!data.waiters.length && <AppText>No waiter accounts yet.</AppText>}
        {data.waiters.map((row) => <Card key={row.id} style={{ gap: space.xs }}>
          <AppText variant="subheading">{row.name}</AppText>
          <AppText variant="caption">{row.bills_served} served · {row.bills_processed} processed · {api.amount(row.net_billed, data.currency)}</AppText>
          {!selected && <Button variant="outline" size="sm" title="View bills" accessibilityLabel={`View bills for ${row.name}`} onPress={() => setSelected(row.id)} />}
        </Card>)}
      </>}
      {(personal || selected) && <>
        <AppText variant="subheading">{personal ? 'My recent bills' : 'Recent bills for this waiter'}</AppText>
        {data.bills.length === 0 && <AppText variant="caption">No bills in this period.</AppText>}
        {data.bills.map((bill) => <Card key={bill.id} style={{ gap: space.xs }}>
          <Row style={{ justifyContent:'space-between', gap: space.sm }}>
            <AppText variant="subheading">{bill.invoice_number}</AppText>
            <AppText>{api.amount(bill.net_billed, data.currency)}</AppText>
          </Row>
          <AppText variant="caption">{new Date(bill.created_at).toLocaleString('en-IN', { timeZone: data.timezone })}</AppText>
          {!personal && bill.billed_by && <AppText variant="caption">Billed by {bill.billed_by}</AppText>}
          {personal && <Button title="Print receipt" size="sm" variant="outline" onPress={() => print(bill.id)} />}
        </Card>)}
      </>}
      <AppText variant="caption">Net billed includes GST and deducts finalized refunds.</AppText>
    </>}
  </View>;
}

function Profile() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const [first, setFirst] = useState(user?.first_name ?? '');
  const [last, setLast] = useState(user?.last_name ?? '');
  const [mobile, setMobile] = useState(user?.mobile ?? '');
  useEffect(() => { void useAuthStore.getState().refreshProfile(); }, []);
  const mutation = useMutation({
    mutationFn: () => updateProfile({ first_name: first.trim(), last_name: last.trim(), mobile: mobile.trim() || null }),
    onSuccess: (profile) => { setUser(profile); toast.success('Profile saved'); },
  });
  return <Card style={{ gap: space.md }}>
    <Row style={{ gap: space.md }}>
      <Avatar name={[user?.first_name, user?.last_name].filter(Boolean).join(' ') || user?.email} imageUrl={user?.avatar_url} />
      <AppText variant="caption" style={{ flex: 1 }} numberOfLines={1}>{user?.email}</AppText>
    </Row>
    <Field label="First name" accessibilityLabel="First name" value={first} onChangeText={setFirst} maxLength={100} />
    <Field label="Last name" accessibilityLabel="Last name" value={last} onChangeText={setLast} maxLength={100} />
    <Field label="Phone" accessibilityLabel="Phone" value={mobile} onChangeText={setMobile} keyboardType="phone-pad" maxLength={50} />
    <Button title="Save profile" loading={mutation.isPending} disabled={!first.trim() || !last.trim()} onPress={() => mutation.mutate()} />
    {mutation.isError && <Issue error={mutation.error} />}
    <Button title="Change password" variant="outline" onPress={() => router.push("/settings/profile")} />
  </Card>;
}

type Pane = 'tables' | 'orders' | 'overview' | 'profile';
const panes: { value: Pane; label: string }[] = [
  { value: 'tables', label: 'Tables' }, { value: 'orders', label: 'My Orders' },
  { value: 'overview', label: 'My Overview' }, { value: 'profile', label: 'Profile' },
];

export function AndroidWaiterDesk() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const tenant = useAuthStore((s) => s.tenant);
  const viewPicker = useProductView('list');
  const { width } = useLayout();
  const grid = viewPicker.view === 'grid';
  const menuWidth = width - 2 * (space.md + space.lg);
  const columns = columnsFor(menuWidth + space.sm, 132 + space.sm, 5);
  const tileWidth = Math.floor((menuWidth - (columns - 1) * space.sm) / columns);
  const [pane, setPane] = useState<Pane>('tables');
  const [payment, setPayment] = useState<'cash' | 'upi' | 'card'>('cash');
  const desk = useWaiterDesk(user?.id ?? '', user?.role === 'waiter');
  const data = desk.workspace.isError ? undefined : desk.workspace.data;
  const order = desk.order.isError ? undefined : desk.order.data;
  const lines = order?.items.filter((line) => !line.is_cancelled) ?? [];
  const total = (order?.totals?.total ?? 0) + (order?.parcel_charge ?? 0);
  const currency = data?.currency;
  const editable = order?.status === 'open';
  const tab = panes.find((option) => option.value === pane);
  return <SafeAreaView style={surface} edges={['top','left','right','bottom']}>
    <Header title={tab?.label ?? 'Waiter'} subtitle={tenant?.company_name ?? 'BillIQ'}
      right={<Button title="Sign out" variant="outline" size="sm" onPress={() => void logout()} />} />
    {data && <View style={{paddingHorizontal:space.md}}><Segmented value={pane} options={panes}
      onChange={(next) => {setPane(next); desk.select(null);}} /></View>}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={content}>
      {desk.workspace.isPending && <AppText>Loading your workspace…</AppText>}
      {desk.workspace.isError && <Issue error={desk.workspace.error} retry={() => void desk.workspace.refetch()} />}
      {data && <>
        {desk.error && <Issue error={desk.error} />}
        {desk.message && <AppText accessibilityRole="alert">{desk.message}</AppText>}
        {!!desk.billed && <Card style={{ gap: space.sm }}>
          <AppText variant="subheading">Bill {desk.billed.number} completed</AppText>
          <Button title="Print receipt" onPress={() => print(desk.billed!.id)} />
          <Button title="Done" variant="outline" onPress={desk.dismissBill} />
        </Card>}
        {pane === 'tables' && <>
          <Button title="New takeaway order" disabled={desk.pending} onPress={() => {setPayment('cash'); setPane('orders'); desk.act({kind:'start',table:null});}} />
          {data.tables.length === 0 && <AppText>No tables have been configured.</AppText>}
          {data.tables.map((table) => <Button key={table.id}
            title={`${table.name} · ${table.order_id ? 'Your order' : table.status}`} variant="outline"
            disabled={desk.pending || (!table.order_id && table.status !== 'available')}
            onPress={() => {
              setPayment('cash');
              setPane('orders');
              if (table.order_id) desk.select(table.order_id);
              else desk.act({kind:'start',table:table.id});
            }} />)}
        </>}
        {pane === 'orders' && !desk.selected && <>
          {data.orders.length === 0 && <AppText>No open orders. Open a table or start a takeaway order.</AppText>}
          {data.orders.map((row) => <Card key={row.id} style={{ gap: space.sm }}>
            <AppText variant="subheading">{row.order_number}</AppText>
            <AppText variant="caption">{data.tables.find((table) => table.id === row.table_id)?.name ?? 'Takeaway'} · {api.amount(row.total,currency)}</AppText>
            <Button title="Resume order" variant="outline" onPress={() => {setPayment('cash'); desk.select(row.id);}} />
          </Card>)}
        </>}
        {pane === 'orders' && !!desk.selected && <>
          <Button title="My Orders" icon="arrow-left" variant="ghost" onPress={() => desk.select(null)} />
          {desk.order.isPending && <AppText>Loading order…</AppText>}
          {desk.order.isError && <Issue error={desk.order.error} retry={() => void desk.order.refetch()} />}
          {order && <Card style={{ gap: space.sm }}>
            <AppText variant="subheading">{order.table_name ?? 'Takeaway'} · {order.order_number}</AppText>
            {!lines.length && <AppText variant="caption">Add an item from the menu.</AppText>}
            {lines.map((item) => <Row key={item.id} style={{ justifyContent:'space-between', gap: space.sm }}>
              <View style={{flex:1}}><AppText>{item.product_name}</AppText><AppText variant="caption">{api.amount(item.line_total,currency)} · {item.sent_quantity} sent</AppText></View>
              <Button title="−" accessibilityLabel={`Decrease ${item.product_name}`} variant="outline" size="sm"
                disabled={!editable || desk.pending || item.quantity <= item.sent_quantity}
                onPress={() => desk.act({kind:'quantity',id:order.id,item:item.id,quantity:Math.max(item.sent_quantity,item.quantity-1)})}/>
              <AppText>{item.quantity}</AppText>
              <Button title="+" accessibilityLabel={`Increase ${item.product_name}`} variant="outline" size="sm"
                disabled={!editable || desk.pending} onPress={() => desk.act({kind:'quantity',id:order.id,item:item.id,quantity:item.quantity+1})}/>
            </Row>)}
            <AppText variant="subheading">Payable {api.amount(total,currency)}</AppText>
            <Button title="Hold order" variant="outline" disabled={desk.pending} onPress={() => desk.select(null)} />
            {editable && data.kitchen_enabled && <Button title="Send to kitchen" variant="outline" disabled={desk.pending || !lines.some((line) => line.quantity > line.sent_quantity)}
              onPress={() => desk.act({kind:'kitchen',id:order.id})}/>}
            {editable && data.checkout_enabled ? <>
              <Segmented value={payment} onChange={setPayment} options={[{value:'cash',label:'Cash'},{value:'upi',label:'UPI'},{value:'card',label:'Card'}]} />
              <Button title={`Checkout · ${api.amount(total,currency)}`} disabled={desk.pending || !lines.length}
                onPress={() => Alert.alert('Confirm payment', `Collect ${api.amount(total,currency)} by ${payment.toUpperCase()}.`, [
                  {text:'Cancel',style:'cancel'}, {text:'Confirm',onPress:() => desk.act({kind:'bill',id:order.id,payment,total})},
                ])} />
            </> : editable && <AppText variant="caption">The cashier can close this bill.</AppText>}
            {!!order.invoice_id && <Button title="Print receipt" onPress={() => print(order.invoice_id!)} />}
          </Card>}
          {order && editable && <Card style={{ gap: space.sm }}>
            <Row style={{ justifyContent: 'space-between', gap: space.sm }}>
              <AppText variant="subheading">Menu</AppText>
              <ProductViewPicker {...viewPicker} />
            </Row>
            <Field placeholder="Search menu" accessibilityLabel="Search menu" value={desk.search} onChangeText={desk.setSearch} />
            {desk.menu.isPending && <AppText>Loading menu…</AppText>}
            {desk.menu.isError && <Issue error={desk.menu.error} retry={() => void desk.menu.refetch()} />}
            {desk.menu.data?.items.length === 0 && <AppText>No items found.</AppText>}
            <View style={grid ? { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm } : { gap: space.sm }}>
              {desk.menu.data?.items.map((item) => (
                <View key={item.id} style={grid
                  ? { width: tileWidth, padding: space.xs, gap: space.xs }
                  : { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
                  {grid && <ProductCover name={item.name} imageUrl={item.image_url} />}
                  <View style={{ flex: 1 }}>
                    <AppText>{item.name}</AppText>
                    <AppText variant="caption">{api.amount(item.selling_price, currency)}</AppText>
                  </View>
                  <Button title="Add" size="sm" variant="outline" accessibilityLabel={`Add ${item.name}`} disabled={desk.pending}
                    onPress={() => desk.act({ kind: 'add', id: order.id, product: item.id })} />
                </View>
              ))}
            </View>
            <Row style={{ gap: space.sm }}>
              <Button title="Previous" size="sm" variant="ghost" disabled={desk.page <= 1} onPress={() => desk.setPage(desk.page-1)} />
              <Button title="Next" size="sm" variant="ghost" disabled={!desk.menu.data?.has_more} onPress={() => desk.setPage(desk.page+1)} />
            </Row>
          </Card>}
        </>}
        {pane === 'overview' && <Report personal />}
        {pane === 'profile' && <Profile />}
      </>}
    </ScrollView>
  </SafeAreaView>;
}

const blank = { first_name: '', last_name: '', email: '', password: '' };
export function AndroidWaiterManagement() {
  const user = useAuthStore((s) => s.user);
  const owner = user?.role === 'owner';
  const client = useQueryClient();
  const config = useQuery({queryKey:['waiter-management',user?.id],queryFn:api.getManagement});
  const available = !!config.data && (config.data.platforms.android || config.data.platforms.web);
  const openOrders = useQuery({
    queryKey: ['restaurant','open-waiter-orders',user?.id], queryFn: api.openWaiterOrders,
    enabled: available, refetchInterval: 12000,
  });
  const team = useQuery({queryKey:['team-members',user?.id],queryFn:listTeamMembers,enabled:owner});
  const [form, setForm] = useState(blank);
  const [adding, setAdding] = useState(false);
  const configKey = ['waiter-management',user?.id];
  const teamKey = ['team-members',user?.id];
  const allow = useMutation({mutationFn:api.allowCheckout,onSuccess:() => void client.invalidateQueries({queryKey:configKey})});
  const memberAccess = useMutation({
    mutationFn: ({ id, active, reports }: {id:string;active?:boolean;reports?:boolean}) => api.setMemberAccess(id,{active,can_view_waiter_reports:reports}),
    onSuccess: () => void client.invalidateQueries({queryKey:teamKey}),
  });
  const add = useMutation({
    mutationFn: () => createTeamMember({...form, first_name:form.first_name.trim(),last_name:form.last_name.trim(), email:form.email.trim(),role:'waiter'}),
    onSuccess: () => {setForm(blank); setAdding(false); void client.invalidateQueries({queryKey:teamKey}); toast.success('Waiter added');},
  });
  const state = config.isError ? undefined : config.data;
  return <SafeAreaView style={surface} edges={['top','left','right','bottom']}>
    <Header title="Team Performance" back />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={content}>
      {config.isPending && <AppText>Loading waiter settings…</AppText>}
      {config.isError && <Issue error={config.error} retry={() => void config.refetch()} />}
      {state && (state.platforms.android && state.can_view_reports ? <Report personal={false} />
        : <AppText>{state.platforms.android ? 'Ask the owner for report access.' : 'Waiter reporting is disabled on Android.'}</AppText>)}
      {available && <Card style={{gap:space.sm}}>
        <AppText variant="subheading">Open waiter orders</AppText>
        {openOrders.isPending && <AppText>Loading open orders…</AppText>}
        {openOrders.isError && <Issue error={openOrders.error} />}
        {openOrders.data?.length === 0 && <AppText variant="caption">No open waiter orders.</AppText>}
        {openOrders.data?.map((row) => <Button key={row.id} variant="outline"
          title={`${row.order_number} · ${row.waiter_name}`} onPress={() => router.push(`/order/${row.id}`)} />)}
      </Card>}
      {owner && state && (state.platforms.android || state.platforms.web) && <Card style={{ gap: space.md }}>
        <AppText variant="subheading">Waiter accounts</AppText>
        <Row style={{ justifyContent:'space-between', gap:space.sm }}>
          <AppText style={{flex:1}}>Allow waiters to close their bills</AppText>
          <Switch accessibilityLabel="Allow waiter checkout" value={state.checkout_enabled} disabled={allow.isPending} onValueChange={(enabled) => allow.mutate(enabled)} />
        </Row>
        {allow.isError && <Issue error={allow.error} />}
        <Button title={adding ? 'Cancel adding waiter' : 'Add waiter'} variant="outline" onPress={() => setAdding((value) => !value)} />
        {adding && <>
          <Field label="First name" value={form.first_name} onChangeText={(first_name) => setForm({...form,first_name})} />
          <Field label="Last name" value={form.last_name} onChangeText={(last_name) => setForm({...form,last_name})} />
          <Field label="Email" value={form.email} autoCapitalize="none" keyboardType="email-address" onChangeText={(email) => setForm({...form,email})} />
          <Field label="Temporary password" value={form.password} secureTextEntry onChangeText={(password) => setForm({...form,password})} />
          <Button title="Save waiter" loading={add.isPending} disabled={!form.first_name.trim() || !form.last_name.trim() || !form.email.trim() || form.password.length < 10}
            onPress={() => add.mutate()} />
          {add.isError && <Issue error={add.error} />}
        </>}
        {team.isError && <Issue error={team.error} />}
        {memberAccess.isError && <Issue error={memberAccess.error} />}
        {team.data?.items.filter((member) => member.role === 'waiter' || member.role === 'manager').map((member) => (
          <Row key={member.id} style={{justifyContent:'space-between',gap:space.sm}}>
            <View style={{flex:1}}><AppText>{member.first_name} {member.last_name}</AppText>
              <AppText variant="caption">{member.role === 'manager' ? 'View team reports' : member.status}</AppText></View>
            {member.role === 'manager'
              ? <Switch accessibilityLabel={`Team reports for ${member.first_name}`} value={!!member.can_view_waiter_reports} disabled={memberAccess.isPending}
                  onValueChange={(reports) => memberAccess.mutate({id:member.id,reports})} />
              : <Button title={member.status === 'active' ? 'Deactivate' : 'Reactivate'} size="sm" variant="outline" disabled={memberAccess.isPending}
                  onPress={() => memberAccess.mutate({id:member.id,active:member.status !== 'active'})} />}
          </Row>
        ))}
      </Card>}
    </ScrollView>
  </SafeAreaView>;
}
