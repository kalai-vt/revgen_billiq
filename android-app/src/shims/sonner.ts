/** Stand-in for the web's `sonner` toast library: shared web hooks (e.g. useOrderCart) report
 * errors through `toast.error(...)`, which on Android goes to the app's own toasts. */
import { toast as appToast } from '~/components/toast';

export const toast = {
  success: (message: string) => appToast.success(message),
  error: (message: string) => appToast.error(message),
  warning: (message: string) => appToast.warning(message),
  info: (message: string) => appToast.info(message),
  message: (message: string) => appToast.info(message),
};
