import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AiAssistLauncher } from './AiAssistLauncher';

const access = vi.hoisted(() => ({ role: 'owner', enabled: true }));
vi.mock('@/features/auth/hooks/useAuth', () => ({ useAuth: () => ({ user: { role: access.role } }) }));
vi.mock('@/features/settings/hooks/useFeatureFlags', () => ({ useFeatureFlags: () => ({ data: { ai_assistance: access.enabled } }) }));
vi.mock('./AiAssistPage', () => ({ AiAssistPage: () => <p>Assistant composer</p> }));

function Location() {
  return <output>{useLocation().pathname}</output>;
}

describe('BillIQ AI Assist launcher', () => {
  beforeEach(() => { access.role = 'owner'; access.enabled = true; });

  it('opens a dialog and keeps the current bill route', async () => {
    render(<MemoryRouter initialEntries={['/restaurant/orders/order-1']}><Location /><AiAssistLauncher /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Open BillIQ AI Assist' }));
    expect(await screen.findByRole('dialog', { name: 'BillIQ AI Assist' })).toBeVisible();
    expect(await screen.findByText('Assistant composer')).toBeVisible();
    expect(screen.getByText('/restaurant/orders/order-1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('hides the launcher for a disabled tenant or a staff role', () => {
    access.enabled = false;
    const { rerender } = render(<MemoryRouter><AiAssistLauncher /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Open BillIQ AI Assist' })).not.toBeInTheDocument();
    access.enabled = true;
    access.role = 'staff';
    rerender(<MemoryRouter><AiAssistLauncher /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Open BillIQ AI Assist' })).not.toBeInTheDocument();
  });
});
