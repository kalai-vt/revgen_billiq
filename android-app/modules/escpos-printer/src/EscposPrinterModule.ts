import { NativeModule, requireNativeModule } from 'expo';

export interface BondedBluetoothDevice {
  address: string;
  name: string;
  /** Best-effort guess from the Bluetooth device class — printers often report "uncategorized". */
  isPrinter: boolean;
}

export interface UsbDeviceInfo {
  deviceName: string;
  vendorId: number;
  productId: number;
  productName: string | null;
  manufacturerName: string | null;
  hasPermission: boolean;
  /** True when the device exposes a bulk OUT endpoint a printer could be listening on. */
  isPrinter: boolean;
}

declare class EscposPrinterModule extends NativeModule<{}> {
  listBondedBluetoothDevices(): Promise<BondedBluetoothDevice[]>;
  printBluetooth(address: string, base64Data: string): Promise<void>;
  printTcp(host: string, port: number, base64Data: string, timeoutMs: number): Promise<void>;
  listUsbDevices(): Promise<UsbDeviceInfo[]>;
  requestUsbPermission(deviceName: string): Promise<boolean>;
  printUsb(deviceName: string, base64Data: string): Promise<void>;
}

export default requireNativeModule<EscposPrinterModule>('EscposPrinter');
