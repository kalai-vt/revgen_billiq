import AsyncStorage from '@react-native-async-storage/async-storage';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import type { Product } from '@/features/products/api';
import * as restaurantApi from '@/features/restaurant/api';
import MenuScreen from '../app/(app)/(tabs)/menu';
import KitchenScreen from '../app/(app)/(tabs)/kitchen';
import ProfileScreen from '../app/(app)/settings/profile';
import { KitchenWorkflowSettings } from '~/components/KitchenWorkflowSettings';
import { MenuPanel } from '~/features/order/MenuPanel';
import { setServerUrl } from '~/lib/serverConfig';
import { useAuthStore } from '~/lib/session';
import { describeE2E, E2E_EMAIL, E2E_PASSWORD, E2E_URL, nodeFetch, uploadFile, webSession } from '~/testing/e2e';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), navigate: jest.fn(), back: jest.fn(), canGoBack: () => false },
  useFocusEffect: (effect: () => void) => jest.requireActual<typeof import('react')>('react').useEffect(effect, [effect]),
}));

jest.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>) => jest.requireActual<typeof import('react')>('react')
    .createElement('RCTView', { ...props, testID: 'native-photo' }),
}));

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

jest.setTimeout(90_000);

describeE2E('Android catalog and shop settings against BillIQ', () => {
  const previousFetch = globalThis.fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrap = (children: ReactNode) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  let product: Product;

  beforeAll(async () => {
    globalThis.fetch = nodeFetch as typeof fetch;
    await setServerUrl(E2E_URL!);
    await useAuthStore.getState().login(E2E_EMAIL, E2E_PASSWORD, false);
    const web = await webSession();
    product = await web.call('/api/products', {
      method: 'POST',
      body: JSON.stringify({ name: 'QC View Coffee', identifier_value: `VIEW-${Date.now()}`, cost_price: 20, selling_price: 65 }),
    });
    for (const [name, code] of [['Fresh Watermelon', 'WATERMELON'], ['Mango Water', 'MANGO']]) {
      await web.call('/api/products', {
        method: 'POST',
        body: JSON.stringify({ name, identifier_value: `${code}-${Date.now()}`, cost_price: 15, selling_price: 50 }),
      });
    }
  });

  afterAll(async () => {
    client.clear();
    await useAuthStore.getState().logout();
    globalThis.fetch = previousFetch;
  });

  it('switches views across the catalog and billing without changing the selected product', async () => {
    const catalog = await render(wrap(<MenuScreen />));
    await screen.findByText('QC View Coffee');
    expect(screen.getByRole('button', { name: 'List', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Grid' }));
    expect(await screen.findByRole('button', { name: 'Grid', selected: true })).toBeTruthy();
    expect(screen.getByText('QC View Coffee')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'List' }));
    expect(await screen.findByRole('button', { name: 'List', selected: true })).toBeTruthy();
    const saved: string = (await AsyncStorage.getItem('billiq.productView'))!;
    const userId = useAuthStore.getState().user!.id;
    expect(JSON.parse(saved).state.views[userId]).toBe('list');
    await catalog.unmount();

    const add = jest.fn();
    await render(wrap(<MenuPanel width={390} quantities={new Map()} onAdd={add} />));
    expect(await screen.findByRole('button', { name: 'List', selected: true })).toBeTruthy();
    await fireEvent.press(await screen.findByLabelText(/Add QC View Coffee/));
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ id: product.id }));
    await fireEvent.press(screen.getByRole('button', { name: 'Grid' }));
    await fireEvent.press(await screen.findByLabelText(/Add QC View Coffee/));
    expect(add).toHaveBeenLastCalledWith(expect.objectContaining({ id: product.id }));
  });

  it('filters Menu and Billing while typing, including ordered-letter shortcuts', async () => {
    const catalog = await render(wrap(<MenuScreen />));
    await screen.findByText('QC View Coffee');
    await fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'm');
    await waitFor(() => {
      expect(screen.getByText('Mango Water')).toBeTruthy();
      expect(screen.queryByText('QC View Coffee')).toBeNull();
    });
    await fireEvent.changeText(screen.getByPlaceholderText('Search items'), 'WM');
    await waitFor(() => {
      expect(screen.getByText('Fresh Watermelon')).toBeTruthy();
      expect(screen.queryByText('Mango Water')).toBeNull();
    });
    expect(screen.queryByText('QC View Coffee')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Clear search'));
    expect(await screen.findByText('QC View Coffee')).toBeTruthy();
    await catalog.unmount();

    await render(wrap(<MenuPanel width={390} quantities={new Map()} onAdd={jest.fn()} />));
    await screen.findByText('QC View Coffee');
    await fireEvent.changeText(screen.getByPlaceholderText('Search items, codes or barcodes'), 'wm');
    expect(await screen.findByText('Fresh Watermelon')).toBeTruthy();
    expect(screen.queryByText('QC View Coffee')).toBeNull();
  });

  it('refreshes an existing Android session to display the profile photo uploaded through web auth', async () => {
    const web = await webSession();
    const oldUrl = useAuthStore.getState().user?.avatar_url;
    const upload = await uploadFile('/api/auth/me/avatar', web.token, 'file', 'avatar.png', 'image/png', png);
    expect(upload.status).toBe(200);
    expect(useAuthStore.getState().user?.avatar_url).toBe(oldUrl);
    await render(wrap(<ProfileScreen />));
    const uri = new URL(upload.body.data.avatar_url, E2E_URL!).href;
    const image = await screen.findByTestId('native-photo');
    expect(image.props.source).toEqual({ uri });
    const photo = await nodeFetch(uri);
    expect(photo.status).toBe(200);
    expect(Buffer.from(await photo.arrayBuffer())).toEqual(png);
    await fireEvent(image, 'load');
    expect(screen.getByLabelText('Profile photo')).toBeTruthy();
  });

  it('lets Android enable one-step completion and picks up web disabling it', async () => {
    const web = await webSession();
    const preference = '/api/settings/business-preferences';
    await web.call('/api/settings', { method: 'PUT', body: JSON.stringify({ simplified_kitchen_workflow: false }) });
    const createTicket = async () => restaurantApi.createKot((await restaurantApi.createOrder({
      order_type: 'takeaway', items: [{ product_id: product.id, quantity: 1 }],
    })).id);
    const ticket = await createTicket();
    const settings = await render(wrap(<KitchenWorkflowSettings />));
    const toggle = await screen.findByLabelText('Simplified kitchen workflow');
    await waitFor(() => expect(screen.getByLabelText('Simplified kitchen workflow')).toBeEnabled());
    await fireEvent(toggle, 'valueChange', true);
    await waitFor(async () => expect((await web.call(preference)).simplified_kitchen_workflow).toBe(true));
    await settings.unmount();

    await render(wrap(<KitchenScreen />));
    await screen.findByText(ticket.kot_number);
    await fireEvent.press(await screen.findByRole('button', { name: 'Complete ticket' }));
    await waitFor(() => expect(screen.queryByText(ticket.kot_number)).toBeNull());
    expect((await restaurantApi.listKots()).find((item) => item.id === ticket.id)?.status).toBe('served');

    await act(async () => {
      await web.call('/api/settings', { method: 'PUT', body: JSON.stringify({ simplified_kitchen_workflow: false }) });
      await createTicket();
    });
    expect(await screen.findByRole('button', { name: 'Start preparing' }, { timeout: 10_000 })).toBeTruthy();
  });
});
