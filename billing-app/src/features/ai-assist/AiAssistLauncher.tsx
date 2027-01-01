import { Bot } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAuth } from '@/features/auth/hooks/useAuth';
import { useFeatureFlags } from '@/features/settings/hooks/useFeatureFlags';
import { cn } from '@/lib/utils';

const AiAssistPage = lazy(() => import('./AiAssistPage').then((page) => ({ default: page.AiAssistPage })));

export function AiAssistLauncher() {
  const { user } = useAuth();
  const { data: flags } = useFeatureFlags();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  if (flags?.ai_assistance !== true || flags.multi_branch || pathname === '/ai-assist' ||
      (user?.role !== 'owner' && user?.role !== 'manager')) return null;
  const aboveCheckout = pathname === '/pos' || pathname.startsWith('/restaurant/orders/') || pathname === '/restaurant/takeaway';
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger aria-label="Open BillIQ AI Assist" title="BillIQ AI Assist"
      className={cn('fixed right-4 z-30 inline-flex size-[52px] items-center justify-center rounded-full border-4 border-primary/35 bg-primary text-primary-foreground shadow-lg ring-offset-background hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 sm:right-6',
        aboveCheckout ? 'bottom-[calc(9rem+env(safe-area-inset-bottom))]' : 'bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-6')}>
      <Bot size={25} aria-hidden="true" />
    </DialogTrigger>
    <DialogContent className="h-[min(44rem,calc(100dvh-1.5rem))] grid-rows-[minmax(0,1fr)] gap-0 overflow-hidden rounded-2xl p-0 sm:top-auto sm:right-6 sm:bottom-24 sm:left-auto sm:h-[min(44rem,calc(100dvh-7.5rem))] sm:max-w-xl sm:translate-x-0 sm:translate-y-0">
      <DialogTitle className="sr-only">BillIQ AI Assist</DialogTitle>
      <DialogDescription className="sr-only">Ask about your business in BillIQ.</DialogDescription>
      <Suspense fallback={<p role="status" className="p-5">Loading AI Assist…</p>}>
        <AiAssistPage embedded pathname={pathname} onNavigate={() => setOpen(false)} />
      </Suspense>
    </DialogContent>
  </Dialog>;
}
