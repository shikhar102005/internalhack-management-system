import { describe, expect, it } from 'vitest';
import {
  classifyNotification,
  sortRankedNotifications,
} from '../../src/modules/notifications/notification.ranker.js';

describe('2-Tier Smart Notification Ranking Engine', () => {
  it('places Tier 1 requirement matches into HOME_PUSH even if module is not priority-flagged', () => {
    const res = classifyNotification(
      'SERVICES',
      { matchesRequirement: true, requirementReason: 'Matches subscribed laundry room' },
      { module: 'SERVICES', priorityRank: 8, isPriority: false, isMuted: false, pushEnabled: true }
    );

    expect(res.tier).toBe(1);
    expect(res.matchesRequirement).toBe(true);
    expect(res.surface).toBe('HOME_PUSH');
    expect(res.userPrioritySnapshot).toBe(8);
  });

  it('keeps non-requirement non-priority alerts inside the module (IN_MODULE)', () => {
    const res = classifyNotification(
      'EVENTS',
      { matchesRequirement: false, requirementReason: null },
      { module: 'EVENTS', priorityRank: 5, isPriority: false, isMuted: false, pushEnabled: true }
    );

    expect(res.tier).toBe(2);
    expect(res.surface).toBe('IN_MODULE');
  });

  it('sends muted Tier 2 notifications to MUTED_ARCHIVE', () => {
    const res = classifyNotification(
      'EVENTS',
      { matchesRequirement: false, requirementReason: null },
      { module: 'EVENTS', priorityRank: 1, isPriority: true, isMuted: true, pushEnabled: true }
    );

    expect(res.surface).toBe('MUTED_ARCHIVE');
  });

  it('ranks Tier 1 active requirements strictly before Tier 2, then breaks ties by user priorityRank', () => {
    const now = new Date('2026-12-07T10:00:00Z');
    const earlier = new Date('2026-12-07T09:00:00Z');

    const sorted = sortRankedNotifications([
      // Tier 2 with rank 1 (high user priority, but NOT an active user requirement)
      { id: 'tier2-rank1', tier: 2, userPrioritySnapshot: 1, isFlagged: false, createdAt: now },
      // Tier 1 with rank 6 (requirement match, lower module priority)
      { id: 'tier1-rank6', tier: 1, userPrioritySnapshot: 6, isFlagged: false, createdAt: earlier },
      // Tier 1 with rank 2 (requirement match AND higher user priority -> wins tie!)
      { id: 'tier1-rank2', tier: 1, userPrioritySnapshot: 2, isFlagged: false, createdAt: earlier },
      // Tier 1 with rank 2 AND flagged -> wins over unflagged equal tier & rank!
      { id: 'tier1-rank2-flagged', tier: 1, userPrioritySnapshot: 2, isFlagged: true, createdAt: earlier },
    ]);

    expect(sorted.map((n) => n.id)).toEqual([
      'tier1-rank2-flagged',
      'tier1-rank2',
      'tier1-rank6',
      'tier2-rank1',
    ]);
  });
});
