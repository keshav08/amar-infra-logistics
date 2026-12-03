import { describe, it, expect } from 'vitest';
import { requirementReference } from '@/lib/requirement-reference';

describe('what the purchaser sees of the requirement while raising its PO', () => {
  it('shows the slip photo when the Site Engineer attached one', () => {
    expect(requirementReference({ media_url: 'https://s3/slip.jpg', items: [] })).toEqual({ photoUrl: 'https://s3/slip.jpg' });
  });

  it('changes with the requirement chosen', () => {
    const a = requirementReference({ media_url: 'data:image/jpeg;base64,AAA' });
    const b = requirementReference({ media_url: 'data:image/jpeg;base64,BBB' });
    expect(a?.photoUrl).not.toBe(b?.photoUrl);
  });

  it('without a photo, gives the voice note in its place', () => {
    expect(requirementReference({ voice_transcript: '  Send 60 tons 16mm rebar to Kodwa bridge  ' })).toEqual({
      photoUrl: undefined,
      voiceNote: 'Send 60 tons 16mm rebar to Kodwa bridge',
      description: undefined,
    });
  });

  it('without a photo, gives the typed description, or the typed lines', () => {
    expect(
      requirementReference({ item_details: { item_name: 'OPC 53', quantity: 100, unit: 'Bags', description: 'For pier P4 casting' } })?.description
    ).toBe('For pier P4 casting');
    expect(
      requirementReference({
        items: [
          { id: '1', category: 'Steel', item_name: 'TMT 16mm', quantity: 12, unit: 'MT', specs_or_description: 'Fe550D' },
          { id: '2', category: 'Cement', item_name: 'OPC 53', quantity: 0, unit: 'Bags' },
        ],
      })?.description
    ).toBe('TMT 16mm: 12 MT (Fe550D)');
  });

  it('treats a blank photo address as no photo', () => {
    expect(requirementReference({ media_url: '   ' })?.photoUrl).toBeUndefined();
  });

  it('shows nothing for an in-house store purchase, which has no requirement', () => {
    expect(requirementReference(undefined)).toBeNull();
    expect(requirementReference(null)).toBeNull();
  });
});
