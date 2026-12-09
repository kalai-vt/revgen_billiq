import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@/lib/api-client';

vi.mock('@/features/auth/api', () => ({ verifyEmail: vi.fn() }));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const authApi = await import('@/features/auth/api');
const { VerifyEmailPage } = await import('./VerifyEmailPage');

function renderPage(url = '/verify-email?token=abc') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <VerifyEmailPage />
    </MemoryRouter>,
  );
}

describe('VerifyEmailPage', () => {
  beforeEach(() => {
    vi.mocked(authApi.verifyEmail).mockReset();
    mockNavigate.mockReset();
  });

  it("shows a \"You're verified\" dialog and signs in with the verified email", async () => {
    vi.mocked(authApi.verifyEmail).mockResolvedValue({ email: 'ada@example.com', already_verified: false });
    const user = userEvent.setup();
    renderPage();

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent("You're verified!");
    expect(dialog).toHaveTextContent('ada@example.com is confirmed');
    expect(authApi.verifyEmail).toHaveBeenCalledTimes(1);
    expect(authApi.verifyEmail).toHaveBeenCalledWith('abc');

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(mockNavigate).toHaveBeenCalledWith('/login', { state: { email: 'ada@example.com' } });
  });

  it('treats a link opened a second time as success, not an error', async () => {
    vi.mocked(authApi.verifyEmail).mockResolvedValue({ email: 'ada@example.com', already_verified: true });
    renderPage();

    expect(await screen.findByRole('dialog')).toHaveTextContent('Your email is already verified');
    expect(screen.queryByText(/couldn't verify/i)).not.toBeInTheDocument();
  });

  it("shows the server's reason when a link can't be used", async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue(
      new ApiError(400, 'This link was replaced by a newer verification email. Open the link in the latest email, or sign in to get a new one.'),
    );
    renderPage();

    expect(await screen.findByText("Couldn't verify this link")).toBeInTheDocument();
    expect(screen.getByText(/replaced by a newer verification email/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the expired state for an expired link', async () => {
    vi.mocked(authApi.verifyEmail).mockRejectedValue(new ApiError(400, 'This verification link has expired. Request a new one.'));
    renderPage();

    expect(await screen.findByText('Link expired')).toBeInTheDocument();
  });

  it('fails without calling the server when the link has no token', async () => {
    renderPage('/verify-email');

    expect(await screen.findByText("Couldn't verify this link")).toBeInTheDocument();
    expect(authApi.verifyEmail).not.toHaveBeenCalled();
  });
});
