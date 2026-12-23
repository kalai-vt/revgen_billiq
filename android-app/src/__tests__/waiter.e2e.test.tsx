import { Alert } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { AndroidWaiterDesk } from '~/features/waiter/WaiterScreens';
import { useAuthStore } from '~/lib/session';
import { setServerUrl } from '~/lib/serverConfig';
import { useDevicePrinters } from '~/lib/printing/devicePrinters';
import { E2E_URL, nodeFetch, routeNativeTcpToNode, startFakePrinter, waitForJob } from '~/testing/e2e';

jest.setTimeout(90_000);

const waiterTest = E2E_URL && process.env.BILLIQ_WAITER_QC ? it : it.skip;

waiterTest('signs in on Android, holds an order, bills it, prints and sees only its own results', async () => {
  const previousFetch = globalThis.fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const printer = await startFakePrinter();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  const password = 'WaiterPass!1234';
  let screenRender: Awaited<ReturnType<typeof render>> | null = null;
  try {
    globalThis.fetch = nodeFetch as typeof fetch;
    routeNativeTcpToNode();
    await setServerUrl(E2E_URL!);
    useDevicePrinters.setState({
      billing: { kind: 'lan', host: '127.0.0.1', port: printer.port, name: 'QC Printer' },
      billingPaperWidth: '80mm',
    });
    await useAuthStore.getState().login('android-qc@waiter.test', password, false);
    expect(useAuthStore.getState().user?.role).toBe('waiter');
    screenRender = await render(<QueryClientProvider client={queryClient}><AndroidWaiterDesk /></QueryClientProvider>);

    await fireEvent.press(await screen.findByText('Android QC · available'));
    await fireEvent.press(await screen.findByLabelText('Add QC Paneer'));
    await screen.findByText(/Payable.*180.00/);
    await fireEvent.press(screen.getByText('Hold order'));
    await fireEvent.press(await screen.findByText('Resume order'));
    await screen.findByText(/Payable.*180.00/);
    await fireEvent.press(screen.getByText('Send to kitchen'));
    await screen.findByText('Sent to kitchen.');
    await fireEvent.press(screen.getByText(/Checkout.*180.00/));
    expect(alert).toHaveBeenCalledWith('Confirm payment', expect.stringContaining('180.00'), expect.any(Array));
    const confirm = alert.mock.calls.at(-1)?.[2]?.find((button) => button.text === 'Confirm');
    await act(async () => { confirm?.onPress?.(); });
    const bill = await screen.findByText(/Bill INV-.* completed/);
    const number = String(bill.props.children.join?.('') ?? bill.props.children).match(/INV-[A-Z0-9-]+/)?.[0];
    expect(number).toBeTruthy();
    await fireEvent.press(screen.getByText('Print receipt'));
    await waitForJob(printer.jobs, 1);
    expect(printer.jobs[0].toString('latin1')).toContain(number);
    await fireEvent.press(screen.getByText('Done'));
    await fireEvent.press(screen.getByText('My Overview'));
    await screen.findByText('My recent bills');
    expect(screen.getByText(number!)).toBeTruthy();
    expect(screen.queryByText('Team Performance')).toBeNull();

    await fireEvent.press(screen.getByText('Profile'));
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Nila QC');
    await fireEvent.press(screen.getByText('Save profile'));
    await waitFor(() => expect(useAuthStore.getState().user?.first_name).toBe('Nila QC'));
  } finally {
    await screenRender?.unmount();
    queryClient.clear();
    await useAuthStore.getState().logout();
    await printer.close();
    alert.mockRestore();
    globalThis.fetch = previousFetch;
  }
});
