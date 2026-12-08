import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import type { BondedBluetoothDevice, UsbDeviceInfo } from '../../../modules/escpos-printer';
import { AppText, Button, Field, IconTile, Row, Segmented } from '~/components/ui';
import { toast } from '~/components/toast';
import type { PrinterTarget } from '~/lib/printing/devicePrinters';
import { listBluetoothPrinters, listUsbPrinters, requestUsbPermission } from '~/lib/printing/transport';
import { errorMessage } from '~/lib/format';
import { colors, radius, space } from '~/theme';

type Kind = PrinterTarget['kind'];

/** Choose this device's printer for one role: a paired Bluetooth printer, a USB printer on OTG,
 * or a network printer by IP. Pairing itself happens in Android's Bluetooth settings. */
export function PrinterPicker({ current, onSelect }: { current: PrinterTarget | null; onSelect: (target: PrinterTarget) => void }) {
  const [kind, setKind] = useState<Kind>(current?.kind ?? 'bluetooth');
  const [loading, setLoading] = useState(false);
  const [btDevices, setBtDevices] = useState<BondedBluetoothDevice[] | null>(null);
  const [usbDevices, setUsbDevices] = useState<UsbDeviceInfo[] | null>(null);
  const [host, setHost] = useState(current?.kind === 'lan' ? current.host : '');
  const [port, setPort] = useState(current?.kind === 'lan' ? String(current.port) : '9100');
  const [lanName, setLanName] = useState(current?.kind === 'lan' ? current.name : '');

  async function scan(which: Kind) {
    setLoading(true);
    try {
      if (which === 'bluetooth') setBtDevices(await listBluetoothPrinters());
      if (which === 'usb') setUsbDevices(await listUsbPrinters());
    } catch (err) {
      toast.error(errorMessage(err, 'Could not list printers'));
    } finally {
      setLoading(false);
    }
  }

  async function pickUsb(device: UsbDeviceInfo) {
    const granted = device.hasPermission || (await requestUsbPermission(device.deviceName).catch(() => false));
    if (!granted) {
      toast.warning('USB access was not allowed. Tap the printer again and choose OK.');
      return;
    }
    onSelect({ kind: 'usb', deviceName: device.deviceName, name: device.productName || device.manufacturerName || `USB ${device.vendorId}:${device.productId}` });
  }

  function saveLan() {
    const portNumber = Number(port);
    if (!/^[\w.-]+$/.test(host.trim())) {
      toast.error('Enter the printer\'s IP address, e.g. 192.168.1.50');
      return;
    }
    if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
      toast.error('Port must be a number between 1 and 65535 (usually 9100).');
      return;
    }
    onSelect({ kind: 'lan', host: host.trim(), port: portNumber, name: lanName.trim() || 'Network printer' });
  }

  return (
    <View style={{ gap: space.md }}>
      <Segmented
        options={[
          { value: 'bluetooth', label: 'Bluetooth', icon: 'bluetooth' },
          { value: 'usb', label: 'USB', icon: 'cpu' },
          { value: 'lan', label: 'Network', icon: 'wifi' },
        ]}
        value={kind}
        onChange={(k) => {
          setKind(k);
          if (k !== 'lan') void scan(k);
        }}
      />

      {kind === 'lan' ? (
        <View style={{ gap: space.sm }}>
          <Row style={{ gap: space.sm }}>
            <Field containerStyle={{ flex: 2 }} label="IP address" icon="globe" value={host} onChangeText={setHost} keyboardType="numbers-and-punctuation" autoCapitalize="none" placeholder="192.168.1.50" />
            <Field containerStyle={{ flex: 1 }} label="Port" value={port} onChangeText={setPort} keyboardType="number-pad" />
          </Row>
          <Field label="Name (optional)" value={lanName} onChangeText={setLanName} placeholder="e.g. Counter printer" />
          <Button title="Use this network printer" icon="check" variant="secondary" onPress={saveLan} />
        </View>
      ) : (
        <View style={{ gap: space.sm }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <AppText variant="caption" style={{ flex: 1 }}>
              {kind === 'bluetooth'
                ? 'Shows printers already paired in Android Settings › Bluetooth.'
                : 'Connect the printer with a USB OTG cable, then refresh.'}
            </AppText>
            <Button icon="refresh-cw" variant="ghost" size="sm" accessibilityLabel="Refresh list" onPress={() => scan(kind)} />
          </Row>
          {loading ? <ActivityIndicator color={colors.primary} /> : null}
          {kind === 'bluetooth' && btDevices ? (
            btDevices.length === 0 ? (
              <AppText variant="caption">No paired Bluetooth devices. Pair the printer in Android settings first.</AppText>
            ) : (
              btDevices
                .slice()
                .sort((a, b) => Number(b.isPrinter) - Number(a.isPrinter))
                .map((d) => (
                  <DeviceRow
                    key={d.address}
                    title={d.name}
                    detail={d.address}
                    selected={current?.kind === 'bluetooth' && current.address === d.address}
                    onPress={() => onSelect({ kind: 'bluetooth', address: d.address, name: d.name })}
                  />
                ))
            )
          ) : null}
          {kind === 'usb' && usbDevices ? (
            usbDevices.length === 0 ? (
              <AppText variant="caption">No USB devices found.</AppText>
            ) : (
              usbDevices.map((d) => (
                <DeviceRow
                  key={d.deviceName}
                  title={d.productName || d.manufacturerName || 'USB device'}
                  detail={`${d.isPrinter ? 'Printer' : 'Not a printer'} · ${d.vendorId}:${d.productId}`}
                  disabled={!d.isPrinter}
                  selected={current?.kind === 'usb' && current.deviceName === d.deviceName}
                  onPress={() => void pickUsb(d)}
                />
              ))
            )
          ) : null}
        </View>
      )}
    </View>
  );
}

function DeviceRow({ title, detail, selected, disabled, onPress }: { title: string; detail: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.device, selected && styles.deviceSelected, pressed && { backgroundColor: colors.accent }, disabled && { opacity: 0.5 }]}
    >
      <IconTile name="printer" tint={selected ? colors.primary : colors.mutedForeground} solid={selected} size={36} />
      <View style={{ flex: 1 }}>
        <AppText variant="subheading">{title}</AppText>
        <AppText variant="caption">{detail}</AppText>
      </View>
      {selected ? <Feather name="check-circle" size={18} color={colors.primary} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  device: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  deviceSelected: { borderColor: colors.primary, backgroundColor: colors.accent },
});
