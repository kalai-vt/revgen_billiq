import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CircleCheckIcon, ClockIcon, XCircleIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { verifyEmail, type VerifyEmailResult } from '@/features/auth/api';
import { ApiError } from '@/lib/api-client';
import { AuthLayout } from '@/features/auth/components/AuthLayout';

type Status = 'loading' | 'success' | 'expired' | 'failed';

const FAILED_FALLBACK = 'This verification link is invalid. Check that you opened the whole link from the email.';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = searchParams.get('token');
  const [status, setStatus] = useState<Status>(token ? 'loading' : 'failed');
  const [result, setResult] = useState<VerifyEmailResult | null>(null);
  const [failure, setFailure] = useState(FAILED_FALLBACK);
  const [dialogOpen, setDialogOpen] = useState(true);
  // One request per page load, even under React StrictMode's dev-only double-invocation of
  // effects. (The server also treats a second open of a used link as "already verified".)
  const requested = useRef(false);

  useEffect(() => {
    if (!token || requested.current) return;
    requested.current = true;

    verifyEmail(token)
      .then((verified) => {
        setResult(verified);
        setStatus('success');
      })
      .catch((err) => {
        if (err instanceof ApiError && err.message.toLowerCase().includes('expired')) {
          setStatus('expired');
          return;
        }
        if (err instanceof ApiError && err.status === 400) setFailure(err.message);
        setStatus('failed');
      });
  }, [token]);

  const goToSignIn = () => navigate('/login', { state: { email: result?.email } });
  const headline = result?.already_verified ? 'Your email is already verified' : "You're verified!";

  return (
    <AuthLayout>
      <Card className="w-full max-w-sm">
        {status === 'loading' && (
          <CardHeader>
            <CardTitle className="text-xl">Verifying your email…</CardTitle>
            <CardDescription>Please wait a moment.</CardDescription>
          </CardHeader>
        )}

        {status === 'success' && (
          <>
            <CardHeader>
              <CircleCheckIcon className="mb-2 size-8 text-primary" />
              <CardTitle className="text-xl">{headline}</CardTitle>
              <CardDescription>Your account is active. You can sign in.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button className="w-full" onClick={goToSignIn}>
                Continue to sign in
              </Button>
            </CardContent>
          </>
        )}

        {status === 'expired' && (
          <>
            <CardHeader>
              <ClockIcon className="mb-2 size-8 text-muted-foreground" />
              <CardTitle className="text-xl">Link expired</CardTitle>
              <CardDescription>
                This verification link has expired. Sign in to request a new one.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full" onClick={() => navigate('/login')}>
                Back to sign in
              </Button>
            </CardContent>
          </>
        )}

        {status === 'failed' && (
          <>
            <CardHeader>
              <XCircleIcon className="mb-2 size-8 text-destructive" />
              <CardTitle className="text-xl">Couldn't verify this link</CardTitle>
              <CardDescription>{failure}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button variant="outline" className="w-full" onClick={() => navigate('/login')}>
                Back to sign in
              </Button>
            </CardContent>
          </>
        )}
      </Card>

      <Dialog open={status === 'success' && dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader className="items-center text-center">
            <CircleCheckIcon className="mb-1 size-12 text-primary" aria-hidden />
            <DialogTitle className="text-xl">{headline}</DialogTitle>
            <DialogDescription>
              {result?.email ? (
                <>
                  <span className="font-medium text-foreground">{result.email}</span> is confirmed and your RevGen
                  BillIQ account is active.
                </>
              ) : (
                'Your RevGen BillIQ account is active.'
              )}{' '}
              Sign in to start billing.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button className="w-full" onClick={goToSignIn}>
              Sign in
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AuthLayout>
  );
}
