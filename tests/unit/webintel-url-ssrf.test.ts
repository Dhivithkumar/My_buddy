import { describe, expect, it } from 'vitest';
import {
  buildSameSiteUrl,
  normalizeRegistrableDomain,
  normalizeWebsiteUrl,
  parseDenylistDomains,
  validatePublicIpAddress,
  validateTargetUrlSyntaxAndHost,
} from '../../src/core';

const TEST_DENYLIST = parseDenylistDomains(`
facebook.com
instagram.com
justdial.com
indiamart.com
business.site
wixsite.com
maps.google.com
`);

describe('Phase 3 URL normalization & SSRF protection', () => {
  it('normalizes candidate URLs, strips tracking params and fragments, and checks denylist', () => {
    const clean = normalizeWebsiteUrl(
      'KovaiDental.IN/about/?utm_source=osm&fbclid=123#team',
      TEST_DENYLIST,
    );
    expect(clean).not.toBeNull();
    expect(clean?.normalizedUrl).toBe('https://kovaidental.in/about');
    expect(clean?.registrableDomain).toBe('kovaidental.in');
    expect(clean?.isDenylisted).toBe(false);

    const denied = normalizeWebsiteUrl('https://myshop.business.site/contact', TEST_DENYLIST);
    expect(denied?.isDenylisted).toBe(true);

    const justdial = normalizeWebsiteUrl('https://www.justdial.com/Tiruppur/XYZ', TEST_DENYLIST);
    expect(justdial?.isDenylisted).toBe(true);

    const domainNorm = normalizeRegistrableDomain('https://shop.wixsite.com/home', TEST_DENYLIST);
    expect(domainNorm.isDenylisted).toBe(true);
    expect(domainNorm.registrableDomain).toBeNull();

    const blogspot = normalizeWebsiteUrl('https://kovai-dental.blogspot.com/about/', TEST_DENYLIST);
    expect(blogspot?.isDenylisted).toBe(false);
    expect(blogspot?.registrableDomain).toBe('kovai-dental.blogspot.com');

    const githubPages = normalizeWebsiteUrl('https://alice.github.io', TEST_DENYLIST);
    expect(githubPages?.isDenylisted).toBe(false);
    expect(githubPages?.registrableDomain).toBe('alice.github.io');

    const carrd = normalizeWebsiteUrl('https://studio.carrd.co/', TEST_DENYLIST);
    expect(carrd?.isDenylisted).toBe(false);
    expect(carrd?.registrableDomain).toBe('studio.carrd.co');
  });

  it('rejects non-HTTP schemes cleanly', () => {
    expect(normalizeWebsiteUrl('javascript:alert(1)', TEST_DENYLIST)).toBeNull();
    expect(normalizeWebsiteUrl('mailto:info@example.com', TEST_DENYLIST)).toBeNull();
    expect(normalizeWebsiteUrl('data:text/html,hi', TEST_DENYLIST)).toBeNull();
  });

  it('resolves same-site subpages only within the exact registrable domain', () => {
    expect(buildSameSiteUrl('https://www.kovaidental.in/home', '/contact-us')).toEqual({
      url: 'https://www.kovaidental.in/contact-us',
      pathname: '/contact-us',
    });
    expect(buildSameSiteUrl('https://kovaidental.in', 'https://facebook.com/kovaidental')).toBeNull();
    expect(buildSameSiteUrl('https://kovaidental.in', 'javascript:void(0)')).toBeNull();
    expect(buildSameSiteUrl('https://alice.github.io/home', '/contact-us')).toEqual({
      url: 'https://alice.github.io/contact-us',
      pathname: '/contact-us',
    });
    expect(buildSameSiteUrl('https://alice.github.io/home', 'https://bob.github.io/about')).toBeNull();
  });

  it.each([
    ['127.0.0.1', false],
    ['127.12.34.56', false],
    ['10.0.0.1', false],
    ['172.16.5.4', false],
    ['172.31.255.255', false],
    ['172.32.0.1', true],
    ['192.168.1.10', false],
    ['169.254.169.254', false],
    ['100.64.0.5', false],
    ['0.0.0.0', false],
    ['::1', false],
    ['::', false],
    ['fe80::1', false],
    ['fc00::1234', false],
    ['fd12:3456::1', false],
    ['::ffff:127.0.0.1', false],
    ['::ffff:169.254.169.254', false],
    ['::ffff:10.0.0.8', false],
    ['1.1.1.1', true],
    ['8.8.8.8', true],
    ['2606:4700:4700::1111', true],
  ])('validates SSRF IP safety for %s -> allowed=%s', (ip, expected) => {
    expect(validatePublicIpAddress(ip).allowed).toBe(expected);
  });

  it('blocks SSRF targets at URL syntax and host level', () => {
    expect(validateTargetUrlSyntaxAndHost('http://127.0.0.1/admin').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('http://169.254.169.254/latest/meta-data').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('http://[::1]/').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('http://localhost:3000/').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('https://printer.local/').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('https://user:secret@example.com/').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('https://example.com:8443/').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('file:///C:/Windows/win.ini').safe).toBe(false);
    expect(validateTargetUrlSyntaxAndHost('https://kovaiknitwear.in/').safe).toBe(true);
  });
});
