import { afterEach, describe, expect, it } from 'vitest';
import { env } from '../../src/config/env.js';
import { AppError } from '../../src/lib/errors.js';
import {
  assertAllowedCampusEmail,
  getAllowedCampusDomains,
  isAllowedCampusEmail,
} from '../../src/plugins/auth.js';

describe('VIT Email Domain Restriction Helpers', () => {
  const originalRestrict = env.RESTRICT_TO_VIT_DOMAINS;
  const originalDomains = env.ALLOWED_VIT_EMAIL_DOMAINS;
  const originalNodeEnv = env.NODE_ENV;

  afterEach(() => {
    env.RESTRICT_TO_VIT_DOMAINS = originalRestrict;
    env.ALLOWED_VIT_EMAIL_DOMAINS = originalDomains;
    env.NODE_ENV = originalNodeEnv;
  });

  it('always limits production access to the two campus domains', () => {
    env.NODE_ENV = 'production';
    env.RESTRICT_TO_VIT_DOMAINS = false;
    env.ALLOWED_VIT_EMAIL_DOMAINS = 'example.com';
    expect(getAllowedCampusDomains()).toEqual(['vitstudent.ac.in', 'vit.ac.in']);
    expect(() => assertAllowedCampusEmail('student@vitstudent.ac.in')).not.toThrow();
    expect(() => assertAllowedCampusEmail('faculty@vit.ac.in')).not.toThrow();
    expect(() => assertAllowedCampusEmail('outsider@example.com')).toThrow(AppError);
  });

  it('validates exact VIT email domains and blocks domain spoofing', () => {
    const domains = ['vitstudent.ac.in', 'vit.ac.in'];
    expect(isAllowedCampusEmail('aarav.sharma2025@vitstudent.ac.in', domains)).toBe(true);
    expect(isAllowedCampusEmail('IEEE.CS@VIT.AC.IN', domains)).toBe(true);
    expect(isAllowedCampusEmail('student@gmail.com', domains)).toBe(false);
    expect(isAllowedCampusEmail('attacker@evil-vit.ac.in', domains)).toBe(false);
    expect(isAllowedCampusEmail('bad@@vit.ac.in', domains)).toBe(false);
  });

  it('normalizes ALLOWED_VIT_EMAIL_DOMAINS with spaces or leading @ prefixes', () => {
    env.ALLOWED_VIT_EMAIL_DOMAINS = ' @vitstudent.ac.in , VIT.AC.IN ';
    expect(getAllowedCampusDomains()).toEqual(['vitstudent.ac.in', 'vit.ac.in']);
  });

  it('allows any email when RESTRICT_TO_VIT_DOMAINS is false and blocks non-VIT emails when true', () => {
    env.RESTRICT_TO_VIT_DOMAINS = false;
    expect(() => assertAllowedCampusEmail('student@gmail.com')).not.toThrow();

    env.RESTRICT_TO_VIT_DOMAINS = true;
    expect(() => assertAllowedCampusEmail('aarav@vitstudent.ac.in')).not.toThrow();
    expect(() => assertAllowedCampusEmail('faculty@vit.ac.in')).not.toThrow();

    try {
      assertAllowedCampusEmail('student@gmail.com');
      expect.unreachable('Expected non-VIT email to throw forbidden error');
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).statusCode).toBe(403);
      expect((err as AppError).message).toContain('@vitstudent.ac.in');
    }
  });
});
