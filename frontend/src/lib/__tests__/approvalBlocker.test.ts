/** approvalBlocker.test.ts – reasons a viewer cannot approve a four-eyes request. */
import { describe, it, expect } from 'vitest';
import { approveBlocker } from '../approvalBlocker';

const req = { requestedBy: 'dave@imi-d.example.de', targetEmail: 'carol@imi-c.example.de' };

describe('approveBlocker', () => {
  it('allows an unknown viewer and an eligible admin', () => {
    expect(approveBlocker(req, null)).toBeNull();
    expect(approveBlocker(req, 'me@imi-a.example.de')).toBeNull();
  });
  it('names the requester, the target and the requester site', () => {
    expect(approveBlocker(req, 'DAVE@imi-d.example.de')).toBe('own');
    expect(approveBlocker(req, 'carol@imi-c.example.de')).toBe('target');
    expect(approveBlocker(req, 'zoe@IMI-D.example.de')).toBe('site');
  });
});
