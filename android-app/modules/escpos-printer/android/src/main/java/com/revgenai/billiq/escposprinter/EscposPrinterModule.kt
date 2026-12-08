package com.revgenai.billiq.escposprinter

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothSocket
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager
import android.os.Build
import android.util.Base64
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Socket
import java.util.UUID

/**
 * Sends already-built ESC/POS bytes to a printer. Deliberately transport-only: receipts and KOTs
 * are rendered in TypeScript by the same `escpos.ts` the web app uses, so a ticket is identical
 * whichever device printed it. Every function is an AsyncFunction, which Expo runs off the JS
 * thread (Queues.DEFAULT), so the blocking socket I/O below never freezes the UI.
 */
class PrinterException(code: String, message: String, cause: Throwable? = null) :
  CodedException(code, message, cause)

class EscposPrinterModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw PrinterException("ERR_NO_CONTEXT", "Android context is not available.")

  override fun definition() = ModuleDefinition {
    Name("EscposPrinter")

    // ---- Bluetooth (classic SPP) ----

    AsyncFunction("listBondedBluetoothDevices") {
      val adapter = requireBluetooth()
      bondedDevices(adapter).map { device ->
        mapOf(
          "address" to device.address,
          "name" to (safeName(device) ?: device.address),
          "isPrinter" to isLikelyPrinter(device),
        )
      }
    }

    AsyncFunction("printBluetooth") { address: String, base64Data: String ->
      val bytes = decode(base64Data)
      val adapter = requireBluetooth()
      if (!BluetoothAdapter.checkBluetoothAddress(address)) {
        throw PrinterException("ERR_BAD_ADDRESS", "\"$address\" is not a valid Bluetooth address.")
      }
      val device = adapter.getRemoteDevice(address)
      val socket = connectSpp(device)
      try {
        val out = socket.outputStream
        var offset = 0
        while (offset < bytes.size) {
          val length = minOf(BT_CHUNK_BYTES, bytes.size - offset)
          out.write(bytes, offset, length)
          out.flush()
          offset += length
        }
        // Many low-cost printers drop the tail of a job if the link closes the instant the last
        // byte is written. Give the printer time to drain its buffer before disconnecting.
        Thread.sleep(minOf(3000L, 250L + bytes.size / 8L))
      } catch (e: IOException) {
        throw PrinterException("ERR_BT_WRITE", "Lost the Bluetooth connection while printing.", e)
      } finally {
        try { socket.close() } catch (_: IOException) {}
      }
    }

    // ---- LAN / Wi-Fi (raw TCP, usually port 9100) ----

    AsyncFunction("printTcp") { host: String, port: Int, base64Data: String, timeoutMs: Int ->
      val bytes = decode(base64Data)
      if (host.isBlank()) throw PrinterException("ERR_BAD_HOST", "No printer IP address is set.")
      if (port !in 1..65535) throw PrinterException("ERR_BAD_PORT", "Printer port $port is not valid.")
      val timeout = timeoutMs.coerceIn(1000, 60000)
      try {
        Socket().use { socket ->
          socket.connect(InetSocketAddress(host.trim(), port), timeout)
          socket.soTimeout = timeout
          val out = socket.getOutputStream()
          out.write(bytes)
          out.flush()
          socket.shutdownOutput()
        }
      } catch (e: IOException) {
        throw PrinterException(
          "ERR_TCP",
          "Could not reach the printer at $host:$port. Check it is on and on the same network. (${e.message ?: e.javaClass.simpleName})",
          e,
        )
      }
    }

    // ---- USB (OTG) ----

    AsyncFunction("listUsbDevices") {
      val manager = usbManager()
      manager.deviceList.values.map { device ->
        mapOf(
          "deviceName" to device.deviceName,
          "vendorId" to device.vendorId,
          "productId" to device.productId,
          "productName" to safeUsbString { device.productName },
          "manufacturerName" to safeUsbString { device.manufacturerName },
          "hasPermission" to manager.hasPermission(device),
          "isPrinter" to (findPrinterOutEndpoint(device) != null),
        )
      }
    }

    AsyncFunction("requestUsbPermission") { deviceName: String, promise: Promise ->
      val manager = usbManager()
      val device = manager.deviceList[deviceName]
      if (device == null) {
        promise.reject(PrinterException("ERR_USB_NOT_FOUND", "That USB printer is no longer connected."))
        return@AsyncFunction
      }
      if (manager.hasPermission(device)) {
        promise.resolve(true)
        return@AsyncFunction
      }
      val ctx = context
      val receiver = object : BroadcastReceiver() {
        override fun onReceive(receiverContext: Context, intent: Intent) {
          if (intent.action != USB_PERMISSION_ACTION) return
          try { ctx.unregisterReceiver(this) } catch (_: IllegalArgumentException) {}
          promise.resolve(intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false))
        }
      }
      val filter = IntentFilter(USB_PERMISSION_ACTION)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ctx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("UnspecifiedRegisterReceiverFlag")
        ctx.registerReceiver(receiver, filter)
      }
      // Explicit (package-scoped) intent: Android 14+ refuses mutable PendingIntents with implicit
      // intents, and the system must be able to add EXTRA_PERMISSION_GRANTED, hence MUTABLE.
      val intent = Intent(USB_PERMISSION_ACTION).setPackage(ctx.packageName)
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
      manager.requestPermission(device, PendingIntent.getBroadcast(ctx, 0, intent, flags))
    }

    AsyncFunction("printUsb") { deviceName: String, base64Data: String ->
      val bytes = decode(base64Data)
      val manager = usbManager()
      val device = manager.deviceList[deviceName]
        ?: throw PrinterException("ERR_USB_NOT_FOUND", "That USB printer is no longer connected.")
      if (!manager.hasPermission(device)) {
        throw PrinterException("ERR_USB_PERMISSION", "Allow BillIQ to use this USB printer first (Settings › Printers).")
      }
      val (usbInterface, endpoint) = findPrinterOutEndpoint(device)
        ?: throw PrinterException("ERR_USB_NOT_PRINTER", "This USB device has no printer output channel.")
      val connection = manager.openDevice(device)
        ?: throw PrinterException("ERR_USB_OPEN", "Could not open the USB printer.")
      try {
        if (!connection.claimInterface(usbInterface, true)) {
          throw PrinterException("ERR_USB_CLAIM", "The USB printer is busy.")
        }
        var offset = 0
        while (offset < bytes.size) {
          val length = minOf(USB_CHUNK_BYTES, bytes.size - offset)
          val chunk = bytes.copyOfRange(offset, offset + length)
          val written = connection.bulkTransfer(endpoint, chunk, length, USB_TIMEOUT_MS)
          if (written < 0) throw PrinterException("ERR_USB_WRITE", "The USB printer stopped responding.")
          offset += written
        }
        connection.releaseInterface(usbInterface)
      } finally {
        connection.close()
      }
    }
  }

  // ---- helpers ----

  private fun decode(base64Data: String): ByteArray {
    val bytes = try {
      Base64.decode(base64Data, Base64.DEFAULT)
    } catch (e: IllegalArgumentException) {
      throw PrinterException("ERR_BAD_DATA", "Print data was not valid base64.", e)
    }
    if (bytes.isEmpty()) throw PrinterException("ERR_EMPTY", "Nothing to print.")
    return bytes
  }

  private fun requireBluetooth(): BluetoothAdapter {
    val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    val adapter = manager?.adapter ?: throw PrinterException("ERR_BT_UNAVAILABLE", "This device has no Bluetooth.")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
      context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
    ) {
      throw PrinterException("ERR_BT_PERMISSION", "Allow BillIQ to use Bluetooth (Nearby devices) to print.")
    }
    if (!adapter.isEnabled) throw PrinterException("ERR_BT_OFF", "Bluetooth is turned off. Turn it on to print.")
    return adapter
  }

  @SuppressLint("MissingPermission") // checked in requireBluetooth()
  private fun bondedDevices(adapter: BluetoothAdapter): List<BluetoothDevice> =
    adapter.bondedDevices?.toList().orEmpty()

  @SuppressLint("MissingPermission")
  private fun safeName(device: BluetoothDevice): String? = try { device.name } catch (_: SecurityException) { null }

  @SuppressLint("MissingPermission")
  private fun isLikelyPrinter(device: BluetoothDevice): Boolean {
    val bluetoothClass = try { device.bluetoothClass } catch (_: SecurityException) { null } ?: return false
    return bluetoothClass.majorDeviceClass == BluetoothClass.Device.Major.IMAGING ||
      bluetoothClass.majorDeviceClass == BluetoothClass.Device.Major.UNCATEGORIZED
  }

  /** Secure RFCOMM first; many cheap thermal printers only accept the insecure variant. */
  @SuppressLint("MissingPermission")
  private fun connectSpp(device: BluetoothDevice): BluetoothSocket {
    var lastError: IOException? = null
    for (secure in listOf(true, false)) {
      val socket = try {
        if (secure) device.createRfcommSocketToServiceRecord(SPP_UUID)
        else device.createInsecureRfcommSocketToServiceRecord(SPP_UUID)
      } catch (e: IOException) {
        lastError = e
        continue
      }
      try {
        socket.connect()
        return socket
      } catch (e: IOException) {
        lastError = e
        try { socket.close() } catch (_: IOException) {}
      }
    }
    throw PrinterException(
      "ERR_BT_CONNECT",
      "Could not connect to the Bluetooth printer. Check it is on, in range and paired.",
      lastError,
    )
  }

  private fun usbManager(): UsbManager =
    context.getSystemService(Context.USB_SERVICE) as? UsbManager
      ?: throw PrinterException("ERR_USB_UNAVAILABLE", "This device does not support USB printers.")

  private fun safeUsbString(read: () -> String?): String? = try { read() } catch (_: SecurityException) { null }

  /** Prefers an interface of the USB printer class; falls back to any interface with a bulk OUT
   * endpoint, since many ESC/POS printers report a vendor-specific class. */
  private fun findPrinterOutEndpoint(device: UsbDevice): Pair<UsbInterface, UsbEndpoint>? {
    val interfaces = (0 until device.interfaceCount).map { device.getInterface(it) }
    val ordered = interfaces.sortedByDescending { it.interfaceClass == UsbConstants.USB_CLASS_PRINTER }
    for (usbInterface in ordered) {
      for (i in 0 until usbInterface.endpointCount) {
        val endpoint = usbInterface.getEndpoint(i)
        if (endpoint.type == UsbConstants.USB_ENDPOINT_XFER_BULK && endpoint.direction == UsbConstants.USB_DIR_OUT) {
          return usbInterface to endpoint
        }
      }
    }
    return null
  }

  companion object {
    private val SPP_UUID: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private const val BT_CHUNK_BYTES = 1024
    private const val USB_CHUNK_BYTES = 16384
    private const val USB_TIMEOUT_MS = 5000
    private const val USB_PERMISSION_ACTION = "com.revgenai.billiq.escposprinter.USB_PERMISSION"
  }
}
