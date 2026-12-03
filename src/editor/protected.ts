/**
 * Protected tokens: text the auto-converter must never touch.
 *
 * Pure: no DOM, no network, no editor state.
 *
 * Three families are protected, per the Phase 3 decision:
 *
 *   - URLs          `https://example.com/path`, `ftp://host`, `www.example.com`
 *   - emails        `user.name+tag@example.co.uk`
 *   - domain/host   `example.com`, `sub.example.co.uk`, `localhost:8080`
 *
 * The reason is not that these are English. It is that a host or an address
 * is *not prose*: the detector's word-level judgement has nothing to say
 * about it, and a false positive inside `example.com` corrupts a link in a
 * way the user cannot easily undo. Protecting them is cheaper than being
 * right about them.
 *
 * The detection is deliberately conservative — it protects whole tokens, so a
 * token that merely *contains* a dot is not automatically protected. `e.g.`
 * and `Ph.D.` are not domains, and protecting them would be wrong.
 */

/**
 * A token that must be left as typed.
 */
export interface ProtectedToken {
  /** The token's text, exactly as it appears. */
  text: string;
  /** Which family it belongs to. */
  kind: 'url' | 'email' | 'domain';
}

/**
 * A URL scheme. `www.` is handled separately, since it has no scheme.
 */
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * An email address.
 *
 * The local part allows the characters that appear in real addresses
 * (`user.name+tag-1`), and the domain part requires a dot and a two-letter
 * or longer TLD, so `a@b` is not treated as an address.
 */
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/**
 * A domain or host.
 *
 * Requires at least one dot and a two-letter or longer TLD, and each label
 * must be a valid hostname label: alphanumeric with interior hyphens.
 *
 * `e.g.` does not match (the TLD is one letter). `Ph.D.` does not match (same
 * reason). `example.com` does match.
 */
const DOMAIN =
  /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/;

/**
 * A host with a port, e.g. `localhost:8080` or `example.com:3000`.
 */
const HOST_WITH_PORT = /^[A-Za-z0-9.-]+:\d{1,5}$/;

/**
 * Is this token a protected URL, email, or domain/host?
 *
 * @param token The token to test, without surrounding whitespace.
 * @returns The protected-token description, or `null` when the token is
 *   ordinary prose and may be considered for conversion.
 */
export function classifyProtected(token: string): ProtectedToken | null {
  if (token.length === 0) return null;

  if (URL_SCHEME.test(token)) {
    return { text: token, kind: 'url' };
  }

  if (EMAIL.test(token)) {
    return { text: token, kind: 'email' };
  }

  // `www.example.com` is a URL in everything but its scheme.
  if (/^www\./i.test(token) && DOMAIN.test(token.slice(4))) {
    return { text: token, kind: 'url' };
  }

  if (DOMAIN.test(token)) {
    return { text: token, kind: 'domain' };
  }

  if (HOST_WITH_PORT.test(token)) {
    return { text: token, kind: 'domain' };
  }

  return null;
}

/**
 * Is this token protected?
 *
 * @param token The token to test, without surrounding whitespace.
 */
export function isProtected(token: string): boolean {
  return classifyProtected(token) !== null;
}
