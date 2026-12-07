import type { NotificationSurface, PlatformModule } from '../../generated/prisma/enums.js';

export interface UserModulePreference {
  module: PlatformModule;
  priorityRank: number;
  isPriority: boolean;
  isMuted: boolean;
  pushEnabled: boolean;
}

export interface RequirementEvaluation {
  matchesRequirement: boolean;
  requirementReason: string | null;
}

export interface NotificationClassification {
  tier: 1 | 2;
  matchesRequirement: boolean;
  requirementReason: string | null;
  userPrioritySnapshot: number;
  surface: NotificationSurface;
}

export interface RankableNotification {
  id: string;
  tier: number;
  userPrioritySnapshot: number;
  isFlagged: boolean;
  createdAt: Date | string;
}

export const DEFAULT_MODULE_PRIORITY: Record<PlatformModule, number> = {
  DINING: 1,
  UTILITIES: 2,
  ACADEMICS: 3,
  NAVIGATION: 4,
  TRANSPORT: 5,
  EVENTS: 6,
  SERVICES: 7,
  INTEGRATION: 8,
};

/**
 * Classifies an incoming notification using the 2-Tier Smart Ranking Model:
 * - Tier 1: Matches an active personal requirement (takes precedence over everything).
 * - Tier 2: General/module notifications sorted by user-configured module priority.
 *
 * Surface placement:
 * - Muted modules -> MUTED_ARCHIVE (unless explicitly flagged/requirement-matched override).
 * - Tier 1 OR user-marked priority module (with push enabled) -> HOME_PUSH.
 * - Otherwise -> IN_MODULE (visible only when opening that module).
 */
export function classifyNotification(
  module: PlatformModule,
  requirement: RequirementEvaluation,
  preference?: UserModulePreference
): NotificationClassification {
  const priorityRank = preference?.priorityRank ?? DEFAULT_MODULE_PRIORITY[module] ?? 5;
  const isPriority = preference?.isPriority ?? false;
  const isMuted = preference?.isMuted ?? false;
  const pushEnabled = preference?.pushEnabled ?? true;

  const tier: 1 | 2 = requirement.matchesRequirement ? 1 : 2;

  let surface: NotificationSurface;
  if (isMuted && tier === 2) {
    surface = 'MUTED_ARCHIVE';
  } else if ((tier === 1 || isPriority) && pushEnabled && !isMuted) {
    surface = 'HOME_PUSH';
  } else if (tier === 1 && !isMuted) {
    surface = 'HOME_PUSH';
  } else {
    surface = 'IN_MODULE';
  }

  return {
    tier,
    matchesRequirement: requirement.matchesRequirement,
    requirementReason: requirement.requirementReason,
    userPrioritySnapshot: priorityRank,
    surface,
  };
}

/**
 * Sorts notifications deterministically:
 * 1. Tier 1 (active user requirements) before Tier 2.
 * 2. Within the same tier, lower user-configured priorityRank wins (tie-breaker).
 * 3. Flagged alerts come before unflagged alerts.
 * 4. Newer timestamps come first.
 */
export function sortRankedNotifications<T extends RankableNotification>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.tier !== b.tier) {
      return a.tier - b.tier;
    }
    if (a.userPrioritySnapshot !== b.userPrioritySnapshot) {
      return a.userPrioritySnapshot - b.userPrioritySnapshot;
    }
    if (a.isFlagged !== b.isFlagged) {
      return a.isFlagged ? -1 : 1;
    }
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    return timeB - timeA;
  });
}
