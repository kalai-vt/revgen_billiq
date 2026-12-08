import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { ApiError, request } from '@/lib/api-client';
import type { Product } from '@/features/products/api';
import { apiUrl } from './serverConfig';

/** Longest side of an uploaded product photo. Big enough for a tablet tile, and a JPEG this size
 * is typically 60–200 KB — far under the server's 2 MB limit and cheap on the plan's storage. */
const MAX_SIDE_PX = 800;

export class PhotoPermissionError extends Error {}

/** Absolute URL for a product's photo. Production stores photos on Vercel Blob (absolute URLs);
 * a local development backend returns a server-relative /uploads/… path. */
export function productImageUri(product: { image_url?: string | null } | null | undefined): string | null {
  const url = product?.image_url;
  if (!url) return null;
  return url.startsWith('/') ? apiUrl(url) : url;
}

/** Takes or picks a photo, lets the user crop it square, and shrinks it for upload. Resolves null
 * if the user cancels. */
export async function pickProductPhoto(source: 'camera' | 'library'): Promise<string | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      throw new PhotoPermissionError('Camera access was not allowed. Enable it for RevGen BillIQ in Android settings.');
    }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 1 };
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || result.assets.length === 0) return null;

  const asset = result.assets[0];
  const context = ImageManipulator.manipulate(asset.uri);
  if (asset.width > MAX_SIDE_PX || asset.height > MAX_SIDE_PX) {
    context.resize(asset.width >= asset.height ? { width: MAX_SIDE_PX } : { height: MAX_SIDE_PX });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return saved.uri;
}

/** POST /api/products/{id}/image — multipart, like the web's logo upload. */
export function uploadProductImage(productId: string, fileUri: string): Promise<Product> {
  const form = new FormData();
  // React Native's FormData takes a { uri, name, type } descriptor for a local file. (This needs
  // React Native's own fetch — see EXPO_PUBLIC_USE_RN_FETCH in metro.config.js.)
  form.append('file', { uri: fileUri, name: 'photo.jpg', type: 'image/jpeg' } as unknown as Blob);
  return request<Product>(`/api/products/${productId}/image`, { method: 'POST', body: form }).catch(explainMissingEndpoint);
}

export function removeProductImage(productId: string): Promise<Product> {
  return request<Product>(`/api/products/${productId}/image`, { method: 'DELETE' }).catch(explainMissingEndpoint);
}

/** A server that predates product photos answers the route itself with FastAPI's bare
 * 404 "Not Found" (a missing product says "Product not found"). Say what that means. */
function explainMissingEndpoint(err: unknown): never {
  if (err instanceof ApiError && err.status === 404 && /^not found$/i.test(err.message.trim())) {
    throw new ApiError(404, "This BillIQ server doesn't support item photos yet. Update the server, then try again.");
  }
  throw err;
}
