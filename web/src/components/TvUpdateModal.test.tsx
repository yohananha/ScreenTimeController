import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TvUpdateModal, TV_UPDATE_HELP_URL } from './TvUpdateModal';
import { useTvUpdateHint } from '../hooks/useTvUpdateHint';
import * as repo from '../firebase/firestoreRepository';
import type { PairedDevice } from '../models/PairedDevice';

vi.mock('../hooks/useTvUpdateHint');
vi.mock('../firebase/firestoreRepository');

const dismiss = vi.fn();
const tv: PairedDevice = { id: 'tv-1', name: 'Living Room TV', lastSeen: null };

function setup(version: string | null, devices: PairedDevice[]) {
  vi.mocked(useTvUpdateHint).mockReturnValue({ version, dismiss });
  vi.mocked(repo.subscribePairedDevices).mockImplementation((_id, cb) => {
    cb(devices);
    return () => {};
  });
  render(<TvUpdateModal familyId="fam-1" />);
}

describe('TvUpdateModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('tells a family with a TV how to update it, with a help link', () => {
    setup('0.1.32', [tv]);
    expect(screen.getByText('Update your TV to version 0.1.32')).toBeInTheDocument();
    expect(screen.getByText('Open Screen Time TV.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'More help' })).toHaveAttribute('href', TV_UPDATE_HELP_URL);

    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(dismiss).toHaveBeenCalled();
  });

  it('shows nothing without a paired TV', () => {
    setup('0.1.32', []);
    expect(screen.queryByText(/Update your TV/)).not.toBeInTheDocument();
  });

  it('shows nothing when there is no new TV version', () => {
    setup(null, [tv]);
    expect(screen.queryByText(/Update your TV/)).not.toBeInTheDocument();
    expect(repo.subscribePairedDevices).not.toHaveBeenCalled();
  });
});
