import { describe, expect, it } from 'vitest';
import { isExcludedVaultPath } from '../src/obsidian/paths';

describe('isExcludedVaultPath', () => {
  it('excludes configured folders, encrypted files, and non-markdown assets', () => {
    const excluded = ['Private', 'Templates/Cards'];

    expect(isExcludedVaultPath('Private/secret.md', excluded)).toBe(true);
    expect(isExcludedVaultPath('private/nested/a.md', excluded)).toBe(true);
    expect(isExcludedVaultPath('Templates/Cards/sample.md', excluded)).toBe(true);
    expect(isExcludedVaultPath('Notes/secret.mdenc', excluded)).toBe(true);
    expect(isExcludedVaultPath('Attachments/image.png', excluded)).toBe(true);
    expect(isExcludedVaultPath('Notes/agent-harness.md', excluded)).toBe(false);
    expect(isExcludedVaultPath('PrivateNotes/public.md', excluded)).toBe(false);
  });
});
