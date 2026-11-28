import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FamilyScreen } from './FamilyScreen';
import { useFamily } from '../../hooks/useFamily';
import { usePairedDevices } from '../../hooks/usePairedDevices';
import { useLanguage } from '../../hooks/useLanguage';
import { useNotificationStatus } from '../../hooks/useNotifications';
import type { FamilyRole } from '../../models/Family';

vi.mock('../../hooks/useFamily');
vi.mock('../../hooks/usePairedDevices');
vi.mock('../../hooks/useLanguage');
vi.mock('../../hooks/useNotifications');

const setMemberRole = vi.fn();
const removeMember = vi.fn();

function renderFamily(members: Record<string, FamilyRole>, uid = 'me', displayNames: Record<string, string> = {}) {
  vi.mocked(useFamily).mockReturnValue({
    state: {
      inviteCode: null,
      joining: false,
      error: null,
      family: { id: 'fam-1', ownerUid: 'me', members, deviceIds: [] },
      displayNames,
    },
    createFamily: vi.fn(),
    generateInvite: vi.fn(),
    joinByCode: vi.fn(),
    setMemberRole,
    removeMember,
  });
  vi.mocked(usePairedDevices).mockReturnValue({
    devices: [{ id: 'tv-1', name: 'Living Room TV', lastSeen: null }],
    state: { busy: false, success: false, message: null },
    claim: vi.fn(),
    reset: vi.fn(),
    rename: vi.fn(),
    unpair: vi.fn(),
  });
  vi.mocked(useLanguage).mockReturnValue({ select: vi.fn(), current: null });
  vi.mocked(useNotificationStatus).mockReturnValue({ status: 'granted', enabling: false, enable: vi.fn() });

  render(
    <MemoryRouter>
      <FamilyScreen familyId="fam-1" uid={uid} />
    </MemoryRouter>,
  );
}

describe('FamilyScreen', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the owner, a paired TV, and the language/notifications rows', () => {
    renderFamily({ me: 'ADMIN' });

    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByText('Owner · you')).toBeInTheDocument();
    expect(screen.getByText('Living Room TV')).toBeInTheDocument();
    expect(screen.getByText('Language')).toBeInTheDocument();
    expect(screen.getByText('Notifications')).toBeInTheDocument();
  });

  it('labels admins and co-parents', () => {
    renderFamily({ me: 'ADMIN', ann: 'ADMIN', bob: 'USER' }, 'me', { ann: 'Ann', bob: 'Bob' });
    expect(screen.getByText('Admin')).toBeInTheDocument();
    expect(screen.getByText('Co-parent')).toBeInTheDocument();
  });

  it('lets an admin promote a co-parent to admin', () => {
    renderFamily({ me: 'ADMIN', bob: 'USER' }, 'me', { bob: 'Bob' });

    fireEvent.click(screen.getByText('Bob'));
    fireEvent.click(screen.getByRole('button', { name: 'Make admin' }));

    expect(setMemberRole).toHaveBeenCalledWith('bob', 'ADMIN');
    expect(screen.queryByRole('button', { name: 'Make admin' })).not.toBeInTheDocument();
  });

  it('lets an admin demote another admin to co-parent', () => {
    renderFamily({ me: 'ADMIN', ann: 'ADMIN' }, 'me', { ann: 'Ann' });

    fireEvent.click(screen.getByText('Ann'));
    fireEvent.click(screen.getByRole('button', { name: 'Make co-parent' }));

    expect(setMemberRole).toHaveBeenCalledWith('ann', 'USER');
  });

  it('removing still goes through the confirmation', () => {
    renderFamily({ me: 'ADMIN', bob: 'USER' }, 'me', { bob: 'Bob' });

    fireEvent.click(screen.getByText('Bob'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from family' }));
    expect(removeMember).not.toHaveBeenCalled();
    expect(screen.getByText('Remove co-parent?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(removeMember).toHaveBeenCalledWith('bob');
  });

  it('a co-parent cannot open member actions, and nobody can manage the owner', () => {
    renderFamily({ me: 'ADMIN', bob: 'USER', cat: 'USER' }, 'bob', { me: 'Owner Parent', cat: 'Cat' });

    fireEvent.click(screen.getByText('Cat'));
    fireEvent.click(screen.getByText('Owner Parent'));
    expect(screen.queryByRole('button', { name: /Make admin|Make co-parent/ })).not.toBeInTheDocument();
    expect(setMemberRole).not.toHaveBeenCalled();
  });
});
